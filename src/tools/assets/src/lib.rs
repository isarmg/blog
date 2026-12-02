#![forbid(unsafe_code)]
mod error;
pub use error::{BuildError, DistributionError, LockError, PublishError};
pub use process::ProcessError;
pub mod inventory;
mod layout;
mod process;
pub mod server_build;
mod source_inputs;

type Result<T> = std::result::Result<T, BuildError>;
use serde_json::json;
use std::{
    env, fs, io,
    path::{Path, PathBuf},
    process::Command,
};

/// Render diagnostic sources at a CLI or development-request boundary.
pub(crate) fn error_chain(error: &(dyn std::error::Error + 'static)) -> String {
    let mut message = error.to_string();
    let mut source = error.source();
    while let Some(error) = source {
        message.push_str(": ");
        message.push_str(&error.to_string());
        source = error.source();
    }
    message
}

pub const RUST: &str = env!("CARGO_PKG_RUST_VERSION");

/// Latch CLI cancellation, stop owned commands.
/// Signal handlers belong to the executable; calling this installs none.
pub fn request_cancellation() {
    process::cancel();
}

/// Bind the conservative compiled implementation basis to this executable.
/// Full source verification snapshots retain the same input categories.
pub fn compiled_inputs() -> Vec<(&'static str, String)> {
    [
        (
            "Cargo.toml",
            include_bytes!("../../../../Cargo.toml").as_slice(),
        ),
        (
            "Cargo.lock",
            include_bytes!("../../../../Cargo.lock").as_slice(),
        ),
    ]
    .into_iter()
    .map(|(name, bytes)| (name, inventory::sha(bytes)))
    .chain(
        include!(concat!(env!("OUT_DIR"), "/builder-inputs.rs"))
            .into_iter()
            .map(|(name, digest)| (name, digest.to_owned())),
    )
    .chain([(
        layout::VENDOR,
        include!(concat!(env!("OUT_DIR"), "/verification-inputs.rs")).to_owned(),
    )])
    .collect()
}

#[derive(Clone, Debug)]
pub struct Options {
    pub root: PathBuf,
    pub offline: bool,
    pub debug: bool,
    pub dist: Option<PathBuf>,
}

/// Probe a path and its parents without following the final component.
fn first_existing_ancestor(path: &Path) -> std::result::Result<&Path, (&Path, io::Error)> {
    for ancestor in path.ancestors() {
        match fs::symlink_metadata(ancestor) {
            Ok(_) => return Ok(ancestor),
            Err(source) if source.kind() == io::ErrorKind::NotFound => {}
            Err(source) => return Err((ancestor, source)),
        }
    }
    unreachable!("invariant: an absolute path has an existing filesystem root");
}

/// A stable product lock covers compilation and publication.
/// Its file is never renamed, removed or repaired by a competing producer.
pub(crate) struct BuildLock {
    root: PathBuf,
    file: Option<fs::File>,
}

impl BuildLock {
    pub(crate) fn acquire(root: &Path) -> std::result::Result<Self, LockError> {
        inventory::physical(root)?;
        let root = root
            .canonicalize()
            .map_err(|source| LockError::Canonicalize {
                path: root.to_path_buf(),
                source,
            })?;
        let directory = root.join("target/.blog-assets");
        let ancestor =
            first_existing_ancestor(&directory).map_err(|(path, source)| LockError::Inspect {
                path: path.to_owned(),
                source,
            })?;
        inventory::physical(ancestor)?;
        fs::create_dir_all(&directory).map_err(|source| LockError::CreateDirectory {
            path: directory.clone(),
            source,
        })?;
        inventory::physical(&directory)?;
        let path = directory.join("build.lock");
        let mut options = fs::OpenOptions::new();
        use std::os::unix::fs::OpenOptionsExt;
        options
            .read(true)
            .write(true)
            .create(true)
            .truncate(false)
            .custom_flags(
                (rustix::fs::OFlags::NOFOLLOW | rustix::fs::OFlags::NONBLOCK).bits() as i32,
            );
        let file = options.open(&path).map_err(|source| LockError::Open {
            path: path.clone(),
            source,
        })?;
        inventory::physical(&path)?;
        let opened = file.metadata().map_err(|source| LockError::Inspect {
            path: path.clone(),
            source,
        })?;
        let current = fs::symlink_metadata(&path).map_err(|source| LockError::Inspect {
            path: path.clone(),
            source,
        })?;
        if !opened.is_file() || !current.is_file() {
            return Err(LockError::InvalidFile);
        }
        use std::os::unix::fs::MetadataExt;
        if opened.nlink() != 1
            || current.nlink() != 1
            || opened.dev() != current.dev()
            || opened.ino() != current.ino()
        {
            return Err(LockError::InvalidIdentity);
        }
        match file.try_lock() {
            Ok(()) => Ok(Self {
                root,
                file: Some(file),
            }),
            Err(fs::TryLockError::WouldBlock) => Err(LockError::Busy { root }),
            Err(fs::TryLockError::Error(source)) => Err(LockError::Acquire { path, source }),
        }
    }

    pub(crate) fn release(mut self) -> std::result::Result<(), LockError> {
        self.unlock()
    }

    fn unlock(&mut self) -> std::result::Result<(), LockError> {
        let Some(file) = self.file.take() else {
            return Ok(());
        };
        file.unlock().map_err(|source| LockError::Release {
            root: self.root.clone(),
            source,
        })
    }

    fn validate(&self, root: &Path) -> std::result::Result<(), LockError> {
        let actual = root
            .canonicalize()
            .map_err(|source| LockError::Canonicalize {
                path: root.to_path_buf(),
                source,
            })?;
        if self.root != actual {
            return Err(LockError::DifferentRoot);
        }
        Ok(())
    }
}

impl Drop for BuildLock {
    fn drop(&mut self) {
        // Unlock before close: a forked child can briefly retain this description.
        if let Err(error) = self.unlock() {
            use std::io::Write as _;
            drop(writeln!(
                std::io::stderr().lock(),
                "{}",
                error_chain(&error)
            ));
        }
    }
}

fn validate_distribution(root: &Path, output: &Path) -> std::result::Result<(), DistributionError> {
    if root.starts_with(output)
        || output.strip_prefix(root).is_ok_and(|path| {
            (path.starts_with("src")
                && !path
                    .strip_prefix(layout::WEB)
                    .is_ok_and(|web| web.starts_with("dist")))
                || [
                    ".cargo",
                    ".git",
                    ".github",
                    "test",
                    "crates",
                    "tools",
                    "compliance",
                    "deploy",
                    "docs",
                    "config",
                    "state",
                    "media",
                    "logs",
                    "run",
                    layout::VENDOR,
                ]
                .iter()
                .any(|directory| path.starts_with(directory))
        })
    {
        return Err(DistributionError::ProtectedDirectory);
    }
    Ok(())
}

pub fn distribution(options: &Options) -> std::result::Result<PathBuf, DistributionError> {
    let output = options
        .dist
        .clone()
        .unwrap_or_else(|| Path::new(layout::WEB).join("dist"));
    resolve_distribution(&options.root, output)
}

fn resolve_distribution(
    root: &Path,
    output: PathBuf,
) -> std::result::Result<PathBuf, DistributionError> {
    inventory::physical(root)?;
    let normalized_root =
        root.canonicalize()
            .map_err(|source| DistributionError::CanonicalizeRoot {
                path: root.to_owned(),
                source,
            })?;
    let root = normalized_root.as_path();
    let output = if output.is_absolute() {
        output
    } else {
        root.join(output)
    };
    validate_distribution(root, &output)?;
    let parent = output.parent().ok_or(DistributionError::MissingName)?;
    let name = output.file_name().ok_or(DistributionError::MissingName)?;
    let ancestor = first_existing_ancestor(parent).map_err(|(path, source)| {
        inventory::InventoryError::InspectPath {
            path: path.to_owned(),
            source,
        }
    })?;
    inventory::physical(ancestor)?;
    let resolved =
        ancestor
            .canonicalize()
            .map_err(|source| DistributionError::CanonicalizeParent {
                path: ancestor.to_path_buf(),
                source,
            })?;
    let missing = parent
        .strip_prefix(ancestor)
        .expect("invariant: existing ancestor is a prefix of the parent");
    if missing
        .components()
        .any(|part| part == std::path::Component::ParentDir)
    {
        return Err(DistributionError::UnresolvedParent);
    }
    let parent = resolved.join(missing);
    let output = parent.join(name);
    validate_distribution(root, &output)?;
    if output.to_str().is_none() {
        return Err(DistributionError::NonUnicodeOutput(output));
    }
    fs::create_dir_all(&parent).map_err(|source| DistributionError::CreateParent {
        path: parent.clone(),
        source,
    })?;
    inventory::physical(&parent)?;
    Ok(output)
}

#[derive(Clone, Copy)]
pub enum WebAction {
    Check,
    Test,
}

pub fn web_action(options: &Options, action: WebAction) -> Result<()> {
    let script = match action {
        WebAction::Check => "check",
        WebAction::Test => "test:unit",
    };
    run_npm(options, script, &[])?;
    Ok(())
}

fn run_npm(options: &Options, script: &str, arguments: &[&std::ffi::OsStr]) -> Result<()> {
    let mut command = Command::new("npm");
    if options.offline {
        command.arg("--offline");
    }
    command
        .args(["run", script])
        .current_dir(options.root.join(layout::WEB));
    if !arguments.is_empty() {
        command.arg("--").args(arguments);
    }
    process::run(
        &mut command,
        process::Policy::build(64 * 1024 * 1024).live_stdout(),
        "Run Web build command",
    )?;
    Ok(())
}

fn cargo_command(root: &Path, manifest: &Path, action: &str) -> Command {
    let mut command = Command::new("cargo");
    command
        .arg(format!("+{RUST}"))
        .arg(action)
        .args(["--locked", "--offline", "--manifest-path"])
        .arg(manifest)
        .current_dir(root);
    command
}

fn validate_generated(directory: &Path) -> std::result::Result<(), PublishError> {
    let metadata = match fs::symlink_metadata(directory) {
        Ok(metadata) => metadata,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(()),
        Err(source) => {
            return Err(PublishError::Inspect {
                path: directory.to_path_buf(),
                source,
            });
        }
    };
    inventory::physical(directory)?;
    if !metadata.is_dir() {
        return Err(PublishError::InvalidDirectory);
    }
    let mut has_provenance = false;
    for path in inventory::walk(directory)? {
        let name = inventory::relative(
            path.strip_prefix(directory)
                .expect("invariant: walked source remains under its root"),
        )?;
        // Validate previous output with the same bounded, identity-checked read.
        drop(inventory::read(&path)?);
        has_provenance |= matches!(
            name.as_str(),
            "blog-assets.json" | "assets/blog-assets.json"
        );
    }
    let first = fs::read_dir(directory)
        .map_err(|source| PublishError::Inspect {
            path: directory.to_path_buf(),
            source,
        })?
        .next()
        .transpose()
        .map_err(|source| PublishError::Inspect {
            path: directory.to_path_buf(),
            source,
        })?;
    if first.is_some() && !has_provenance {
        return Err(PublishError::MissingProvenance(directory.to_path_buf()));
    }
    Ok(())
}

fn receipt_destination(path: &Path, dist: &Path) -> std::result::Result<PathBuf, PublishError> {
    if !path.is_absolute() {
        return Err(PublishError::RelativeReceipt);
    }
    let parent = path.parent().ok_or(PublishError::RelativeReceipt)?;
    let name = path.file_name().ok_or(PublishError::RelativeReceipt)?;
    inventory::physical(parent)?;
    let path = parent
        .canonicalize()
        .map_err(|source| PublishError::Canonicalize {
            path: parent.to_path_buf(),
            source,
        })?
        .join(name);
    if path.starts_with(dist) {
        return Err(PublishError::OverlappingReceipt);
    }
    Ok(path)
}

fn rename_output(from: &Path, to: &Path) -> std::result::Result<(), PublishError> {
    fs::rename(from, to).map_err(|source| PublishError::Rename {
        from: from.to_path_buf(),
        to: to.to_path_buf(),
        source,
    })
}

fn restore_outputs(operation: PublishError, moves: &[(&Path, &Path)]) -> PublishError {
    let mut failure = operation;
    for (from, to) in moves {
        if let Err(rollback) = rename_output(from, to) {
            failure = PublishError::Rollback {
                operation: Box::new(failure),
                rollback: Box::new(rollback),
            };
        }
    }
    failure
}

fn backup_output(output: &Path, backup: &Path) -> std::result::Result<bool, PublishError> {
    match fs::rename(output, backup) {
        Ok(()) => Ok(true),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(false),
        Err(source) => Err(PublishError::Rename {
            from: output.to_path_buf(),
            to: backup.to_path_buf(),
            source,
        }),
    }
}

fn publish_distribution(
    _owner: &BuildLock,
    dist: &Path,
    staged: &Path,
    backup: &Path,
    receipt: Option<(&Path, &[u8])>,
) -> std::result::Result<(), PublishError> {
    validate_generated(dist)?;
    let receipt = receipt
        .map(|(path, bytes)| -> std::result::Result<_, PublishError> {
            use std::io::Write;
            use std::os::unix::fs::PermissionsExt;
            let path = receipt_destination(path, dist)?;
            let parent = path
                .parent()
                .expect("invariant: normalized absolute receipt has a parent");
            let mut builder = tempfile::Builder::new();
            builder
                .prefix(".blog-frontend-receipt-")
                .permissions(fs::Permissions::from_mode(0o600));
            let mut temporary =
                builder
                    .tempfile_in(parent)
                    .map_err(|source| PublishError::StageReceipt {
                        path: parent.to_path_buf(),
                        source,
                    })?;
            temporary
                .write_all(bytes)
                .map_err(PublishError::WriteReceipt)?;
            temporary
                .as_file()
                .sync_all()
                .map_err(PublishError::SyncReceipt)?;
            Ok((temporary, path))
        })
        .transpose()?;
    let previous = backup.join("previous-dist");
    let had_previous = backup_output(dist, &previous)?;
    if let Err(error) = rename_output(staged, dist) {
        return Err(if had_previous {
            restore_outputs(error, &[(previous.as_path(), dist)])
        } else {
            error
        });
    }
    if let Some((temporary, path)) = receipt
        && let Err(error) = temporary.persist_noclobber(path)
    {
        let mut restore = vec![(dist, staged)];
        if had_previous {
            restore.push((previous.as_path(), dist));
        }
        return Err(restore_outputs(
            PublishError::PersistReceipt(error),
            &restore,
        ));
    }
    Ok(())
}

pub fn build(options: &Options) -> Result<()> {
    let owner = BuildLock::acquire(&options.root)?;
    build_locked(options, &owner)?;
    owner.release()?;
    Ok(())
}

pub(crate) fn build_locked(options: &Options, owner: &BuildLock) -> Result<PathBuf> {
    owner.validate(&options.root)?;
    let dist = distribution(options)?;
    validate_generated(&dist)?;
    let receipt = env::var_os("BLOG_FRONTEND_METADATA_FILE")
        .map(|path| receipt_destination(Path::new(&path), &dist))
        .transpose()?;
    let before = inventory::snapshot(&options.root)?;
    let parent = dist
        .parent()
        .expect("invariant: distribution path has a parent");
    let stage = tempfile::Builder::new()
        .prefix(layout::WEB_STAGE_PREFIX)
        .tempdir_in(parent)
        .map_err(BuildError::Staging)?;
    let staged = stage.path().join("dist");
    let mut arguments = vec![
        std::ffi::OsStr::new("--outDir"),
        staged.as_os_str(),
        std::ffi::OsStr::new("--emptyOutDir"),
    ];
    if options.debug {
        arguments.extend([
            std::ffi::OsStr::new("--mode"),
            std::ffi::OsStr::new("development"),
        ]);
    }
    run_npm(options, "build", &arguments)?;
    let files = inventory::files(&staged)?;
    if !files.contains_key("index.html") || !files.contains_key("assets/blog-assets.json") {
        return Err(BuildError::IncompleteDistribution);
    }
    if inventory::snapshot(&options.root)? != before {
        return Err(BuildError::SourceChanged);
    }
    let receipt = receipt.map(|path| {
        let runtime = json!({
            "format": 1,
            "bundler": "vite",
            "runtime": "react",
            "distribution": dist,
            "source": before,
            "files": files,
        });
        let bytes = serde_json::to_vec(&runtime).expect("invariant: source receipt is JSON");
        (path, bytes)
    });
    if let Err(error) = publish_distribution(
        owner,
        &dist,
        &staged,
        stage.path(),
        receipt
            .as_ref()
            .map(|(path, bytes)| (path.as_path(), bytes.as_slice())),
    ) {
        if matches!(error, PublishError::Rollback { .. }) {
            // The previous distribution may still be in this directory.
            let _recovery_directory = stage.keep();
        }
        return Err(error.into());
    }
    println!("Built {}", dist.display());
    Ok(dist)
}

#[cfg(test)]
#[path = "../../../../test/tools/assets/unit/lib.rs"]
mod tests;
