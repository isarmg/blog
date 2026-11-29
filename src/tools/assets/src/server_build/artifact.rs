//! Bounded physical artifact reads and durable publication of build metadata.
use super::{NativeBuildError, Result};
use std::{
    fs,
    io::{self, Read, Write},
    path::{Path, PathBuf},
};

pub(super) fn path(root: &Path, relative: &str) -> Result<PathBuf> {
    crate::inventory::relative(Path::new(relative))?;
    Ok(root.join(relative))
}

pub(super) fn read(file: &Path, maximum: u64) -> Result<Vec<u8>> {
    crate::inventory::physical(file)?;
    let before =
        fs::symlink_metadata(file).map_err(|source| NativeBuildError::InspectArtifact {
            path: file.to_owned(),
            source,
        })?;
    if !before.is_file() || before.file_type().is_symlink() || before.len() > maximum {
        return Err(NativeBuildError::InvalidArtifact(file.to_owned()));
    }
    let mut handle = fs::File::open(file).map_err(|source| NativeBuildError::OpenArtifact {
        path: file.to_owned(),
        source,
    })?;
    use std::os::unix::fs::MetadataExt;
    let opened = handle
        .metadata()
        .map_err(|source| NativeBuildError::InspectOpenedArtifact {
            path: file.to_owned(),
            source,
        })?;
    if opened.ino() != before.ino() || opened.dev() != before.dev() {
        return Err(NativeBuildError::ArtifactChanged(file.to_owned()));
    }
    let mut bytes = Vec::with_capacity(before.len() as usize);
    (&mut handle)
        .take(maximum + 1)
        .read_to_end(&mut bytes)
        .map_err(|source| NativeBuildError::ReadArtifact {
            path: file.to_owned(),
            source,
        })?;
    let after = handle
        .metadata()
        .map_err(|source| NativeBuildError::InspectOpenedArtifact {
            path: file.to_owned(),
            source,
        })?;
    let before_modified = before
        .modified()
        .map_err(|source| NativeBuildError::ArtifactTime {
            path: file.to_owned(),
            source,
        })?;
    let after_modified = after
        .modified()
        .map_err(|source| NativeBuildError::ArtifactTime {
            path: file.to_owned(),
            source,
        })?;
    if bytes.len() as u64 != before.len()
        || after.len() != before.len()
        || after_modified != before_modified
    {
        return Err(NativeBuildError::ArtifactChanged(file.to_owned()));
    }
    Ok(bytes)
}

pub(super) fn private_receipt_directory() -> Result<tempfile::TempDir> {
    use std::os::unix::fs::PermissionsExt;
    let directory = std::env::temp_dir();
    tempfile::Builder::new()
        .prefix("blog-rust-web-build-")
        .permissions(fs::Permissions::from_mode(0o700))
        .tempdir_in(&directory)
        .map_err(|source| NativeBuildError::CreateReceiptDirectory {
            path: directory,
            source,
        })
}

pub(super) fn canonicalize(path: &Path) -> Result<PathBuf> {
    path.canonicalize()
        .map_err(|source| NativeBuildError::Canonicalize {
            path: path.to_owned(),
            source,
        })
}

pub(super) fn validate_destination(destination: &Path) -> Result<()> {
    match fs::symlink_metadata(destination) {
        Ok(info) => {
            if !info.is_file() || info.file_type().is_symlink() {
                return Err(NativeBuildError::UnsafeDestination(destination.to_owned()));
            }
            crate::inventory::physical(destination)?;
        }
        Err(source) if source.kind() == io::ErrorKind::NotFound => {}
        Err(source) => {
            return Err(NativeBuildError::InspectDestination {
                path: destination.to_owned(),
                source,
            });
        }
    }
    Ok(())
}

pub(super) fn publish_bytes(destination: &Path, bytes: &[u8]) -> Result<()> {
    let parent = destination
        .parent()
        .expect("invariant: native output has a parent directory");
    let mut temporary = tempfile::NamedTempFile::new_in(parent).map_err(|source| {
        NativeBuildError::StageReceipt {
            path: parent.to_owned(),
            source,
        }
    })?;
    temporary
        .write_all(bytes)
        .map_err(|source| NativeBuildError::WriteReceipt {
            path: destination.to_owned(),
            source,
        })?;
    temporary
        .as_file()
        .sync_all()
        .map_err(|source| NativeBuildError::SyncReceipt {
            path: destination.to_owned(),
            source,
        })?;
    temporary
        .persist(destination)
        .map_err(|source| NativeBuildError::PersistReceipt {
            path: destination.to_owned(),
            source,
        })?;
    fs::File::open(parent)
        .map_err(|source| NativeBuildError::OpenReceiptDirectory {
            path: parent.to_owned(),
            source,
        })?
        .sync_all()
        .map_err(|source| NativeBuildError::SyncReceiptDirectory {
            path: parent.to_owned(),
            source,
        })?;
    Ok(())
}

fn create_export_directory(directory: &Path) -> Result<()> {
    let mut ancestor = directory;
    loop {
        match fs::symlink_metadata(ancestor) {
            Ok(_) => break,
            Err(source) if source.kind() == io::ErrorKind::NotFound => {
                ancestor = ancestor
                    .parent()
                    .expect("invariant: absolute export path has a filesystem root");
            }
            Err(source) => {
                return Err(NativeBuildError::InspectDestination {
                    path: ancestor.to_owned(),
                    source,
                });
            }
        }
    }
    crate::inventory::physical(ancestor)?;
    fs::create_dir_all(directory).map_err(|source| NativeBuildError::CreateExportDirectory {
        path: directory.to_owned(),
        source,
    })?;
    crate::inventory::physical(directory)?;
    Ok(())
}

pub(super) fn export_metadata(receipt_directory: &Path, export: &Path) -> Result<()> {
    if !export.is_absolute() {
        return Err(NativeBuildError::RelativeExport);
    }
    create_export_directory(export)?;
    for source in crate::inventory::walk(receipt_directory)? {
        let relative = source
            .strip_prefix(receipt_directory)
            .expect("invariant: receipt traversal stays within its temporary directory");
        let output = export.join(relative);
        let parent = output
            .parent()
            .expect("invariant: metadata export remains beneath its directory");
        create_export_directory(parent)?;
        validate_destination(&output)?;
        publish_bytes(&output, &crate::inventory::read(&source)?)?;
    }
    Ok(())
}

#[cfg(test)]
#[path = "../../../../../test/tools/assets/unit/server_build/artifact.rs"]
mod tests;
