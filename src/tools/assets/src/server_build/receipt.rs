//! Verify the canonical, binary-bound asset inventory and build identity.
use super::{
    BuildMode, NativeBuildError, Result, SourceStamp, TARGET,
    artifact::{path, read},
    name,
};
use crate::inventory::sha as digest;
#[cfg(test)]
use blog_build_contract::manifest::AssetRecord;
use blog_build_contract::{
    identity::BuildIdentity,
    is_sha256_hex,
    manifest::{AssetManifest, MAX_ASSET_BYTES},
};
use serde::{Deserialize, Serialize};
use std::{collections::BTreeSet, path::Path};

const RECEIPT_FORMAT: &str = "blog-assets-receipt-v1";

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Receipt {
    format: String,
    binary_sha256: String,
    inventory_sha256: String,
    identity_sha256: String,
    inventory: AssetManifest,
    identity: BuildIdentity,
}

pub(super) fn canonical_json(value: &impl Serialize) -> Vec<u8> {
    serde_json::to_vec(value).expect("invariant: receipt metadata serializes to JSON")
}

fn valid_version(value: &str) -> bool {
    let (core, suffix) = value
        .split_once(['-', '+'])
        .map_or((value, None), |(core, suffix)| (core, Some(suffix)));
    let mut components = core.splitn(3, '.');
    let valid_core = (0..3).all(|_| {
        components
            .next()
            .is_some_and(|part| !part.is_empty() && part.bytes().all(|byte| byte.is_ascii_digit()))
    });
    valid_core
        && suffix.is_none_or(|suffix| {
            !suffix.is_empty()
                && suffix
                    .bytes()
                    .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'.' | b'-'))
        })
}

fn embedded_metadata(binary: &[u8], encoded: &[u8], sha256: &str) -> bool {
    memchr::memmem::find(binary, encoded).is_some()
        && memchr::memmem::find(binary, sha256.as_bytes()).is_some()
}

fn verify_assets(inventory: &AssetManifest, dist: &Path, binary: &[u8]) -> Result<()> {
    inventory.validate()?;
    let mut actual = crate::inventory::walk(dist)?
        .into_iter()
        .map(|path| {
            crate::inventory::relative(
                path.strip_prefix(dist)
                    .expect("invariant: walked assets remain under their distribution"),
            )
        })
        .collect::<std::result::Result<BTreeSet<_>, _>>()?;
    for asset in &inventory.files {
        let source = path(dist, &asset.path)?;
        let bytes = read(&source, MAX_ASSET_BYTES)?;
        if bytes.len() as u64 != asset.size
            || digest(&bytes) != asset.sha256
            || !actual.remove(&asset.path)
        {
            return Err(NativeBuildError::AssetBytes(asset.path.clone()));
        }
        if memchr::memmem::find(binary, &bytes).is_none() {
            return Err(NativeBuildError::MissingEmbeddedAsset(asset.path.clone()));
        }
    }
    if !actual.is_empty() {
        return Err(NativeBuildError::UnlistedAssets);
    }
    Ok(())
}

/// Verify an existing receipt without running the candidate executable.
pub fn verify(binary: &Path, dist: &Path, receipt_file: &Path) -> Result<()> {
    let encoded = read(receipt_file, 16 * 1024 * 1024)?;
    let receipt: Receipt =
        serde_json::from_slice(&encoded).map_err(|source| NativeBuildError::DecodeReceipt {
            path: receipt_file.to_owned(),
            source,
        })?;
    if canonical_json(&receipt) != encoded || receipt.format != RECEIPT_FORMAT {
        return Err(NativeBuildError::NoncanonicalReceipt);
    }
    if !is_sha256_hex(&receipt.binary_sha256)
        || !is_sha256_hex(&receipt.inventory_sha256)
        || !is_sha256_hex(&receipt.identity_sha256)
    {
        return Err(NativeBuildError::InvalidReceiptDigest);
    }
    let inventory = canonical_json(&receipt.inventory);
    let identity = canonical_json(&receipt.identity);
    if digest(&inventory) != receipt.inventory_sha256
        || digest(&identity) != receipt.identity_sha256
        || receipt.identity.web_assets_sha256 != receipt.inventory_sha256
    {
        return Err(NativeBuildError::ReceiptMetadataDigest);
    }
    validate_identity(&receipt.identity)?;
    let bytes = read(binary, 1024 * 1024 * 1024)?;
    if digest(&bytes) != receipt.binary_sha256
        || !embedded_metadata(&bytes, &inventory, &receipt.inventory_sha256)
        || !embedded_metadata(&bytes, &identity, &receipt.identity_sha256)
    {
        return Err(NativeBuildError::BinaryReceiptMismatch);
    }
    verify_assets(&receipt.inventory, dist, &bytes)
}

fn validate_identity(identity: &BuildIdentity) -> Result<()> {
    identity.validate()?;
    if !name(&identity.product) || identity.target != TARGET {
        return Err(NativeBuildError::InvalidIdentity);
    }
    if identity.source_dirty.is_none() {
        return Err(NativeBuildError::MissingReceiptSourceStamp);
    }
    if !valid_version(&identity.version) {
        return Err(NativeBuildError::InvalidVersion);
    }
    Ok(())
}

pub(super) fn read_compiled(
    receipt_directory: &Path,
    binary: &Path,
    dist: &Path,
    package: &str,
    revision: &str,
    stamp: &SourceStamp,
    mode: BuildMode,
) -> Result<Receipt> {
    let inventory_bytes = read(
        &receipt_directory.join(format!("{package}-web-assets.json")),
        16 * 1024 * 1024,
    )?;
    let identity_bytes = read(
        &receipt_directory.join(format!("{package}-build-identity.json")),
        16 * 1024 * 1024,
    )?;
    let inventory: AssetManifest =
        serde_json::from_slice(&inventory_bytes).map_err(NativeBuildError::DecodeInventory)?;
    let identity: BuildIdentity =
        serde_json::from_slice(&identity_bytes).map_err(NativeBuildError::DecodeIdentity)?;
    validate_identity(&identity)?;
    if canonical_json(&inventory) != inventory_bytes || canonical_json(&identity) != identity_bytes
    {
        return Err(NativeBuildError::NoncanonicalMetadata);
    }
    if !(identity.product == package
        && identity.source_revision == revision
        && identity.source_dirty == Some(stamp.source_dirty)
        && identity.source_tree_sha256.as_deref() == Some(stamp.source_tree_sha256.as_str())
        && identity.build_mode == mode
        && identity.web_assets_sha256 == digest(&inventory_bytes))
    {
        return Err(NativeBuildError::CompiledIdentityMismatch);
    }
    let binary_bytes = read(binary, 1024 * 1024 * 1024)?;
    let identity_sha256 = digest(&identity_bytes);
    if !embedded_metadata(&binary_bytes, &inventory_bytes, &identity.web_assets_sha256) {
        return Err(NativeBuildError::MissingEmbeddedInventory);
    }
    if !embedded_metadata(&binary_bytes, &identity_bytes, &identity_sha256) {
        return Err(NativeBuildError::BinaryReceiptMismatch);
    }
    verify_assets(&inventory, dist, &binary_bytes)?;
    Ok(Receipt {
        format: RECEIPT_FORMAT.into(),
        binary_sha256: digest(&binary_bytes),
        inventory_sha256: identity.web_assets_sha256.clone(),
        identity_sha256,
        inventory,
        identity,
    })
}

#[cfg(test)]
#[path = "../../../../../test/tools/assets/unit/server_build/receipt.rs"]
mod tests;
