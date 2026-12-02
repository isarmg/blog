//! Source input rules shared by the builder's build script and runtime checks.
//!
//! The compiled implementation basis deliberately remains conservative: it
//! includes vendored dependencies, test inputs and provenance records.
//! The full source verification receipt retains this coverage
//! independently of Cargo's selected compilation units.

use crate::layout;
use sha2::{Digest, Sha256};
use std::{
    collections::BTreeMap,
    fs,
    io::{self, Read},
    path::{Component, Path, PathBuf},
};

pub(crate) type Files = BTreeMap<String, String>;
pub(crate) const MAX_FILE: u64 = 32 * 1024 * 1024;
pub(crate) const MAX_PACKAGE_FILES: usize = 16_384;
pub(crate) const MAX_VERIFICATION_FILES: usize = 131_072;
pub(crate) const VERIFICATION_ROOTS: [&str; 5] = [
    layout::VENDOR,
    "docs",
    "test",
    "compliance",
    "src/build-contract",
];

fn invalid(message: impl Into<String>) -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, message.into())
}

fn hex_digest(bytes: &[u8]) -> String {
    const HEX: &[u8; 16] = b"0123456789abcdef";
    let mut output = String::with_capacity(bytes.len() * 2);
    for &byte in bytes {
        output.push(char::from(HEX[usize::from(byte >> 4)]));
        output.push(char::from(HEX[usize::from(byte & 0xf)]));
    }
    output
}

pub(crate) fn sha(bytes: &[u8]) -> String {
    hex_digest(&Sha256::digest(bytes))
}

pub(crate) fn relative(path: &Path) -> io::Result<String> {
    if path.as_os_str().is_empty()
        || path.is_absolute()
        || !path
            .components()
            .all(|part| matches!(part, Component::Normal(_)))
    {
        return Err(invalid(format!(
            "Uncontrolled relative path: {}",
            path.display()
        )));
    }
    let name = path.to_str().ok_or_else(|| invalid("Path must be UTF-8"))?;
    if name.contains('\\') {
        return Err(invalid(format!(
            "Backslashes are forbidden in source/output paths: {name}"
        )));
    }
    Ok(name.to_owned())
}

pub(crate) fn physical(path: &Path) -> io::Result<()> {
    physical_metadata(path).map(drop)
}

fn non_link_metadata(path: &Path) -> io::Result<fs::Metadata> {
    let metadata = fs::symlink_metadata(path)?;
    if metadata.file_type().is_symlink() {
        return Err(invalid(format!(
            "Symlink input/output is forbidden: {}",
            path.display()
        )));
    }
    Ok(metadata)
}

fn physical_metadata(path: &Path) -> io::Result<fs::Metadata> {
    for ancestor in path.ancestors().skip(1) {
        non_link_metadata(ancestor)?;
    }
    non_link_metadata(path)
}

fn bounded_file(info: &fs::Metadata, path: &Path) -> io::Result<()> {
    if !info.is_file() || info.len() > MAX_FILE {
        return Err(invalid(format!(
            "Expected bounded physical file: {}",
            path.display()
        )));
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        if info.nlink() != 1 {
            return Err(invalid(format!(
                "Hard linked input/output is forbidden: {}",
                path.display()
            )));
        }
    }
    Ok(())
}

fn same_file(before: &fs::Metadata, after: &fs::Metadata) -> io::Result<bool> {
    let same = before.len() == after.len() && before.modified()? == after.modified()?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        Ok(same
            && before.dev() == after.dev()
            && before.ino() == after.ino()
            && before.ctime() == after.ctime()
            && before.ctime_nsec() == after.ctime_nsec())
    }
    #[cfg(not(unix))]
    Ok(same)
}

/// Bound reads and reject links, replacements or changes while bytes are read.
pub(crate) fn read(path: &Path) -> io::Result<Vec<u8>> {
    let before = physical_metadata(path)?;
    bounded_file(&before, path)?;
    let mut file = fs::File::open(path)?;
    let opened = file.metadata()?;
    bounded_file(&opened, path)?;
    if !same_file(&before, &opened)? {
        return Err(invalid(format!(
            "Input changed while opening: {}",
            path.display()
        )));
    }
    let mut bytes = Vec::with_capacity(before.len() as usize);
    (&mut file).take(MAX_FILE + 1).read_to_end(&mut bytes)?;
    let after = file.metadata()?;
    let current = physical_metadata(path)?;
    bounded_file(&after, path)?;
    bounded_file(&current, path)?;
    if bytes.len() as u64 != before.len()
        || !same_file(&before, &after)?
        || !same_file(&before, &current)?
    {
        return Err(invalid(format!(
            "Input changed while reading: {}",
            path.display()
        )));
    }
    Ok(bytes)
}

fn ignored_name(name: &std::ffi::OsStr) -> bool {
    matches!(
        name.to_str(),
        Some(".git" | "__pycache__" | ".pytest_cache")
    )
}

fn generated_web_entry(name: &std::ffi::OsStr, at_web_root: bool) -> bool {
    let name = name.to_str();
    name == Some("node_modules")
        || at_web_root
            && name.is_some_and(|name| name == "dist" || name.starts_with(layout::WEB_STAGE_PREFIX))
}

fn append_paths(
    root: &Path,
    paths: &mut Vec<PathBuf>,
    maximum: usize,
    web: Option<&Path>,
) -> io::Result<()> {
    match fs::symlink_metadata(root) {
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(()),
        Err(error) => return Err(error),
        Ok(_) => physical(root)?,
    }
    let mut entries = fs::read_dir(root)?.collect::<io::Result<Vec<_>>>()?;
    entries.sort_by_key(|entry| entry.file_name());
    for entry in entries {
        let name = entry.file_name();
        let path = entry.path();
        if ignored_name(&name)
            || web.is_none() && name == "target" && root.join("Cargo.toml").is_file()
            || web.is_some_and(|web| generated_web_entry(&name, root == web))
        {
            continue;
        }
        let kind = entry.file_type()?;
        if kind.is_symlink() {
            return Err(invalid(format!(
                "Symlink input/output is forbidden: {}",
                path.display()
            )));
        }
        if kind.is_dir() {
            append_paths(&path, paths, maximum, web)?;
        } else if kind.is_file() {
            paths.push(path);
        } else {
            return Err(invalid(format!(
                "Special object is forbidden: {}",
                path.display()
            )));
        }
        if paths.len() > maximum {
            return Err(invalid("Input/output file count exceeds bound"));
        }
    }
    Ok(())
}

pub(crate) fn walk(root: &Path, maximum: usize) -> io::Result<Vec<PathBuf>> {
    let mut paths = Vec::new();
    append_paths(root, &mut paths, maximum, None)?;
    Ok(paths)
}

pub(crate) fn web_paths(web: &Path) -> io::Result<Vec<PathBuf>> {
    physical(web)?;
    let mut paths = Vec::new();
    append_paths(web, &mut paths, MAX_PACKAGE_FILES, Some(web))?;
    Ok(paths)
}

pub(crate) fn verification_paths(repository: &Path) -> io::Result<Vec<PathBuf>> {
    let mut paths = Vec::new();
    for name in VERIFICATION_ROOTS {
        append_paths(
            &repository.join(name),
            &mut paths,
            MAX_VERIFICATION_FILES,
            None,
        )?;
    }
    Ok(paths)
}

/// Preserve the receipt's path-NUL-hex-digest-newline encoding and ordering.
pub(crate) fn digest(files: &Files) -> String {
    let mut digest = Sha256::new();
    for (name, hash) in files {
        digest.update(name.as_bytes());
        digest.update([0]);
        digest.update(hash.as_bytes());
        digest.update(b"\n");
    }
    hex_digest(&digest.finalize())
}

pub(crate) fn hash(path: &Path) -> io::Result<String> {
    Ok(sha(&read(path)?))
}

pub(crate) fn hash_files(repository: &Path, paths: Vec<PathBuf>) -> io::Result<Files> {
    paths
        .into_iter()
        .map(|path| {
            let name = relative(
                path.strip_prefix(repository)
                    .map_err(|source| io::Error::new(io::ErrorKind::InvalidData, source))?,
            )?;
            Ok((name, hash(&path)?))
        })
        .collect()
}

pub(crate) fn verification_inputs(repository: &Path) -> io::Result<Files> {
    hash_files(repository, verification_paths(repository)?)
}

#[cfg(test)]
#[path = "../../../../test/tools/assets/unit/source_inputs.rs"]
mod tests;
