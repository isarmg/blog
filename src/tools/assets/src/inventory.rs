use crate::{
    layout,
    source_inputs::{self, SnapshotFiles},
};
use serde_json::{Value, json};
use std::{
    collections::BTreeMap,
    io,
    path::{Path, PathBuf},
};

mod error;
pub use error::InventoryError;

type Result<T> = std::result::Result<T, InventoryError>;

pub type Files = BTreeMap<String, String>;
pub const MAX_FILE: u64 = source_inputs::MAX_FILE;

pub fn sha(bytes: &[u8]) -> String {
    source_inputs::sha(bytes)
}

pub fn relative(path: &Path) -> Result<String> {
    source_inputs::relative(path).map_err(|source| InventoryError::RelativePath {
        path: path.to_owned(),
        source,
    })
}

pub fn physical(path: &Path) -> Result<()> {
    source_inputs::physical(path).map_err(|source| InventoryError::InspectPath {
        path: path.to_owned(),
        source,
    })
}

pub fn read(path: &Path) -> Result<Vec<u8>> {
    source_inputs::read(path).map_err(|source| InventoryError::Read {
        path: path.to_owned(),
        source,
    })
}

pub fn walk(root: &Path) -> Result<Vec<PathBuf>> {
    source_inputs::walk(root, source_inputs::MAX_PACKAGE_FILES).map_err(|source| {
        InventoryError::EnumerateSource {
            path: root.to_owned(),
            source,
        }
    })
}

pub fn files(root: &Path) -> Result<Files> {
    walk(root)?
        .into_iter()
        .map(|path| {
            Ok((
                relative(
                    path.strip_prefix(root)
                        .expect("invariant: walked source remains under its root"),
                )?,
                sha(&read(&path)?),
            ))
        })
        .collect()
}

/// Validate immutable historical evidence while allowing the maintained source
/// to evolve. Current implementation bytes are recorded separately by snapshot.
pub fn maintained_source(repository: &Path, directory: &Path) -> Result<Value> {
    let source = receipt(&directory.join("ORIGIN.json"))?;
    validate_maintained_source(repository, directory, source)
}

fn validate_maintained_source(repository: &Path, directory: &Path, source: Value) -> Result<Value> {
    if !(source["format"] == 1
        && source["ownership"] == "repository-maintained"
        && source["changes"]
            .as_array()
            .is_some_and(|changes| !changes.is_empty()))
    {
        return Err(InventoryError::Ownership);
    }
    let upstream = &source["upstream"];
    let mut original = None;
    for kind in ["receipt", "archive"] {
        let name = upstream[kind]
            .as_str()
            .ok_or(InventoryError::MissingEvidence("original source evidence"))?;
        relative(Path::new(name))?;
        let bytes = read(&repository.join(name))?;
        if upstream[format!("{kind}_sha256")].as_str() != Some(sha(&bytes).as_str()) {
            return Err(InventoryError::OriginalEvidenceChanged(name.into()));
        }
        if kind == "receipt" {
            original = Some(serde_json::from_slice::<Value>(&bytes).map_err(|source| {
                InventoryError::Receipt {
                    path: repository.join(name),
                    source,
                }
            })?);
        }
    }
    let original = original.expect("invariant: original receipt is read before its archive");
    if !(original["package"] == upstream["package"]
        && original["version"] == upstream["version"]
        && original["files"]
            .as_object()
            .is_some_and(|files| !files.is_empty()))
    {
        return Err(InventoryError::OriginalIdentityChanged);
    }
    if let Some(license) = original["files"]["LICENSE"].as_str()
        && sha(&read(&directory.join("LICENSE"))?) != license
    {
        return Err(InventoryError::LicenseChanged);
    }
    Ok(source)
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum OriginRequirement {
    Required,
    Optional,
}

pub fn builder_source(directory: &Path, requirement: OriginRequirement) -> Result<Option<Value>> {
    let Some(source) = optional_receipt(&directory.join("ORIGIN.json"))? else {
        return match requirement {
            OriginRequirement::Required => Err(InventoryError::MissingBuilderOrigin),
            OriginRequirement::Optional => Ok(None),
        };
    };
    let repository = directory
        .ancestors()
        .nth(Path::new(layout::BUILDER).components().count())
        .ok_or(InventoryError::BuilderLayout)?;
    let source = validate_maintained_source(repository, directory, source)?;
    if source["package"] != env!("CARGO_PKG_NAME") {
        return Err(InventoryError::BuilderIdentity);
    }
    Ok(Some(source))
}

/// Hash authored Web inputs and the sources and evidence of the native builder.
pub fn snapshot(root: &Path) -> Result<Value> {
    let web = root.join(layout::WEB);
    let mut hashes = SnapshotFiles::default();
    let web_paths =
        source_inputs::web_paths(&web, &web).map_err(|source| InventoryError::EnumerateSource {
            path: web.clone(),
            source,
        })?;
    let web_inputs =
        hashes
            .collect(&web, web_paths)
            .map_err(|source| InventoryError::SnapshotSource {
                path: web.clone(),
                source,
            })?;
    if !web_inputs.contains_key("package-lock.json") {
        return Err(InventoryError::MissingEvidence("Web package-lock.json"));
    }
    let builder = root.join(layout::BUILDER);
    let builder_source = builder_source(
        &builder,
        if root.join("blog-assets.json").is_file() {
            OriginRequirement::Required
        } else {
            OriginRequirement::Optional
        },
    )?;
    let verification_inputs =
        hashes
            .verification_inputs(root)
            .map_err(|source| InventoryError::SnapshotSource {
                path: root.to_owned(),
                source,
            })?;
    let mut builder_inputs =
        hashes
            .collect(root, walk(&builder)?)
            .map_err(|source| InventoryError::SnapshotSource {
                path: builder.clone(),
                source,
            })?;
    for name in ["Cargo.toml", "Cargo.lock", ".cargo/config.toml"] {
        if let Some(digest) = optional_hash(&mut hashes, &root.join(name))? {
            builder_inputs.insert(name.into(), digest);
        }
    }
    builder_inputs.insert(
        layout::VENDOR.into(),
        source_inputs::digest(&verification_inputs),
    );
    if builder_inputs.contains_key("src/tools/assets/Cargo.toml") {
        for (name, digest) in crate::compiled_inputs() {
            if builder_inputs.get(name) != Some(&digest) {
                return Err(InventoryError::StaleBuilder(name.into()));
            }
        }
    }
    Ok(json!({
        "web_inputs": web_inputs,
        "builder_inputs": builder_inputs,
        "builder_source": builder_source,
        "verification_inputs": verification_inputs
    }))
}

fn receipt(path: &Path) -> Result<Value> {
    parse_receipt(path, &read(path)?)
}

fn parse_receipt(path: &Path, bytes: &[u8]) -> Result<Value> {
    serde_json::from_slice(bytes).map_err(|source| InventoryError::Receipt {
        path: path.to_owned(),
        source,
    })
}

fn optional_receipt(path: &Path) -> Result<Option<Value>> {
    match read(path) {
        Ok(bytes) => parse_receipt(path, &bytes).map(Some),
        Err(InventoryError::Read { source, .. }) if source.kind() == io::ErrorKind::NotFound => {
            Ok(None)
        }
        Err(error) => Err(error),
    }
}

fn optional_hash(hashes: &mut SnapshotFiles, path: &Path) -> Result<Option<String>> {
    match hashes.hash(path) {
        Ok(digest) => Ok(Some(digest)),
        Err(source) if source.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(source) => Err(InventoryError::SnapshotSource {
            path: path.to_owned(),
            source,
        }),
    }
}

#[cfg(test)]
#[path = "../../../../test/tools/assets/unit/inventory.rs"]
mod tests;
