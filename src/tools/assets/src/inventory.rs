use crate::{layout, source_inputs};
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

/// Hash local Web inputs, the native builder and verification inputs.
pub fn snapshot(root: &Path) -> Result<Value> {
    let web = root.join(layout::WEB);
    let web_paths =
        source_inputs::web_paths(&web).map_err(|source| InventoryError::EnumerateSource {
            path: web.clone(),
            source,
        })?;
    let web_inputs = source_inputs::hash_files(&web, web_paths).map_err(|source| {
        InventoryError::SnapshotSource {
            path: web.clone(),
            source,
        }
    })?;
    if !web_inputs.contains_key("package-lock.json") {
        return Err(InventoryError::MissingWebLock);
    }
    let builder = root.join(layout::BUILDER);
    let verification_inputs = source_inputs::verification_inputs(root).map_err(|source| {
        InventoryError::SnapshotSource {
            path: root.to_owned(),
            source,
        }
    })?;
    let mut builder_inputs =
        source_inputs::hash_files(root, walk(&builder)?).map_err(|source| {
            InventoryError::SnapshotSource {
                path: builder.clone(),
                source,
            }
        })?;
    for name in ["Cargo.toml", "Cargo.lock", ".cargo/config.toml"] {
        if let Some(digest) = optional_hash(&root.join(name))? {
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
        "verification_inputs": verification_inputs
    }))
}

fn optional_hash(path: &Path) -> Result<Option<String>> {
    match source_inputs::hash(path) {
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
