//! Bind the build to the actual checked-out source and Git revision.
use super::{NativeBuildError, Result, artifact::canonicalize};
use crate::{layout, process};
use serde::{Deserialize, Serialize};
use std::{collections::BTreeSet, fs, path::Path, process::Command};

pub(super) fn revision(value: &str) -> bool {
    value.len() == 40
        && value
            .bytes()
            .all(|b| b.is_ascii_digit() || matches!(b, b'a'..=b'f'))
}

fn git(root: &Path, args: &[&str]) -> Result<String> {
    let bytes = process::run(
        Command::new("git").args(args).current_dir(root),
        process::Policy::git(4 * 1024 * 1024),
        "Query local Git identity",
    )
    .map_err(NativeBuildError::GitCommand)?;
    Ok(String::from_utf8(bytes)
        .map_err(NativeBuildError::GitEncoding)?
        .trim()
        .to_owned())
}

/// Digest the actual checked-out source, including untracked authored files.
/// Git's excludes omit build/runtime state; explicit generated output prefixes
/// cannot enter the source stamp even when an old ignore rule was incomplete.
#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct SourceStamp {
    pub source_revision: String,
    pub source_dirty: bool,
    pub source_tree_sha256: String,
}

// Field order preserves the source digest's canonical JSON encoding.
#[derive(Serialize)]
struct SourceFile {
    executable: bool,
    sha256: String,
}

pub fn source_stamp(root: &Path) -> Result<SourceStamp> {
    if canonicalize(Path::new(&git(root, &["rev-parse", "--show-toplevel"])?))?
        != canonicalize(root)?
    {
        return Err(NativeBuildError::SourceCheckout);
    }
    let current = git(root, &["rev-parse", "HEAD"])?;
    if !revision(&current) {
        return Err(NativeBuildError::SourceRevision);
    }
    let output = process::run(
        Command::new("git")
            .args([
                "ls-files",
                "--cached",
                "--others",
                "--exclude-standard",
                "-z",
            ])
            .current_dir(root),
        process::Policy::git(64 * 1024 * 1024),
        "List local Git source inputs",
    )
    .map_err(NativeBuildError::GitSourceInputs)?;
    let generated_prefixes = [
        "target/".to_owned(),
        "dist/".into(),
        format!("{}/dist/", layout::WEB),
        format!("{}/node_modules/", layout::WEB),
        format!("{}/{}", layout::WEB, layout::WEB_STAGE_PREFIX),
        format!("{}/target/", layout::BUILDER),
        ".local-run/".into(),
    ];
    let mut names = BTreeSet::new();
    for name in output
        .split(|byte| *byte == 0)
        .filter(|name| !name.is_empty())
    {
        let name = std::str::from_utf8(name).map_err(NativeBuildError::GitSourceName)?;
        crate::inventory::relative(Path::new(name))?;
        let relative = Path::new(name);
        if relative.ancestors().any(|ancestor| {
            ancestor.file_name().is_some_and(|name| name == "target")
                && ancestor
                    .parent()
                    .is_some_and(|parent| root.join(parent).join("Cargo.toml").is_file())
        }) {
            continue;
        }
        if generated_prefixes
            .iter()
            .any(|prefix| name.starts_with(prefix))
        {
            continue;
        }
        names.insert(name);
    }
    let mut files = std::collections::BTreeMap::new();
    for name in names {
        let path = root.join(name);
        let info = match fs::symlink_metadata(&path) {
            Ok(info) => info,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => continue,
            Err(source) => {
                return Err(NativeBuildError::InspectSource { path, source });
            }
        };
        if info.file_type().is_symlink() {
            return Err(NativeBuildError::SourceSymlink(name.to_owned()));
        }
        let bytes = crate::inventory::read(&path)?;
        use std::os::unix::fs::PermissionsExt;
        files.insert(
            name,
            SourceFile {
                executable: info.permissions().mode() & 0o111 != 0,
                sha256: crate::inventory::sha(&bytes),
            },
        );
    }
    Ok(SourceStamp {
        source_revision: current,
        source_dirty: !git(root, &["status", "--porcelain=v1", "--untracked-files=all"])?
            .is_empty(),
        source_tree_sha256: crate::inventory::sha(
            &serde_json::to_vec(&files).expect("invariant: source stamp maps serialize to JSON"),
        ),
    })
}

#[cfg(test)]
#[path = "../../../../../test/tools/assets/unit/server_build/source.rs"]
mod tests;
