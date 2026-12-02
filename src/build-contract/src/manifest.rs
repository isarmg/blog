//! Metadata and validation shared by asset generation, receipt verification and startup.

use serde::{Deserialize, Serialize};

/// Inventory format identity. Its canonical compact JSON bytes are hashed verbatim.
pub const MANIFEST_FORMAT: &str = "blog-browser-assets-v1";
pub const MAX_ASSET_BYTES: u64 = 64 * 1024 * 1024;
pub const MAX_TOTAL_BYTES: u64 = 256 * 1024 * 1024;
pub const MAX_FILES: usize = 16_384;

#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(deny_unknown_fields)]
pub struct AssetManifest {
    pub format: String,
    pub files: Vec<AssetRecord>,
}

#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(deny_unknown_fields)]
pub struct AssetRecord {
    pub path: String,
    pub content_type: String,
    pub size: u64,
    pub sha256: String,
}

#[derive(Debug, thiserror::Error)]
pub enum ManifestError {
    #[error("unsupported Web inventory format")]
    Format,
    #[error("invalid Web inventory size")]
    Count,
    #[error("unsafe Web asset path")]
    Path,
    #[error("Web inventory is not strictly sorted")]
    Order,
    #[error("Web asset content type differs")]
    ContentType,
    #[error("invalid Web asset digest")]
    Digest,
    #[error("Web asset exceeds byte budget")]
    AssetBudget,
    #[error("Web inventory exceeds byte budget")]
    TotalBudget,
}

impl AssetManifest {
    /// Validate the metadata before any consumer reads paths from it.
    ///
    /// # Errors
    /// A path, digest, size, content type or inventory order is invalid.
    pub fn validate(&self) -> Result<(), ManifestError> {
        if self.format != MANIFEST_FORMAT {
            return Err(ManifestError::Format);
        }
        if self.files.is_empty() || self.files.len() > MAX_FILES {
            return Err(ManifestError::Count);
        }
        let mut previous = None;
        let mut total = 0;
        for file in &self.files {
            let path = file.path.as_str();
            if !safe_relative(path) {
                return Err(ManifestError::Path);
            }
            if previous.is_some_and(|previous| previous >= path) {
                return Err(ManifestError::Order);
            }
            previous = Some(path);
            if file.content_type != content_type(path) {
                return Err(ManifestError::ContentType);
            }
            if !crate::is_sha256_hex(&file.sha256) {
                return Err(ManifestError::Digest);
            }
            if file.size > MAX_ASSET_BYTES {
                return Err(ManifestError::AssetBudget);
            }
            total += file.size;
            if total > MAX_TOTAL_BYTES {
                return Err(ManifestError::TotalBudget);
            }
        }
        Ok(())
    }
}

#[must_use]
pub fn safe_relative(path: &str) -> bool {
    !path.is_empty()
        && path.len() <= 4096
        && path.split('/').all(|part| {
            !part.is_empty()
                && part != "."
                && part != ".."
                && part.len() <= 255
                && part
                    .bytes()
                    .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'.'))
        })
}

/// Explicit MIME mappings; unknown outputs remain binary and cannot be sniffed.
#[must_use]
pub fn content_type(path: &str) -> &'static str {
    match path.rsplit_once('.').map_or(path, |(_, suffix)| suffix) {
        "html" | "htm" => "text/html; charset=utf-8",
        "js" | "mjs" => "text/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "json" | "map" => "application/json",
        "txt" | "md" => "text/plain; charset=utf-8",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "avif" => "image/avif",
        "mp4" => "video/mp4",
        "ico" => "image/x-icon",
        "woff" => "font/woff",
        "woff2" => "font/woff2",
        "ttf" => "font/ttf",
        "otf" => "font/otf",
        "wasm" => "application/wasm",
        "webmanifest" => "application/manifest+json",
        "xml" => "application/xml",
        _ => "application/octet-stream",
    }
}
