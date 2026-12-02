//! Build-bound Web resources and shared HTTP semantics, independent of the server framework.
//!
//! Use [`build::generate`] in `build.rs` and include its generated source at runtime.
//! The generator snapshots each file through its opened asset directory.

use bytes::Bytes;
use http::{HeaderMap, HeaderValue, Method, Response, StatusCode, header};
use sha2::{Digest, Sha256};
use std::{
    fs::File,
    io::Read,
    path::{Component, Path},
};

pub mod build;
mod error;
pub use blog_build_contract::identity;
pub use blog_build_contract::manifest::{
    AssetManifest, AssetRecord, MANIFEST_FORMAT, content_type,
};
use blog_build_contract::manifest::{MAX_ASSET_BYTES, MAX_FILES, MAX_TOTAL_BYTES, safe_relative};

pub use error::Error;
type Result<T> = std::result::Result<T, Error>;

/// A generated resource with a strong `ETag` derived from the exact bytes.
#[derive(Clone, Copy, Debug)]
pub struct EmbeddedAsset {
    pub path: &'static str,
    pub content_type: &'static str,
    pub bytes: &'static [u8],
    pub etag: &'static str,
    pub immutable: bool,
}

/// A manifest whose paths, sizes, serialization and digest have been verified.
#[derive(Debug)]
pub struct VerifiedManifest(AssetManifest);

impl VerifiedManifest {
    #[must_use]
    pub fn files(&self) -> &[AssetRecord] {
        &self.0.files
    }
}

/// Verify inventory format, canonical ordering/serialization and its bound digest.
pub(crate) fn verify_manifest(manifest: &str, digest: &str) -> Result<VerifiedManifest> {
    if manifest.len() > 8 * 1024 * 1024 {
        return Err(Error::ManifestBudget);
    }
    let parsed: AssetManifest = serde_json::from_str(manifest)?;
    parsed.validate()?;
    if serde_json::to_string(&parsed)? != manifest {
        return Err(Error::ManifestCanonical);
    }
    if !crate::is_sha256_hex(digest) || sha256(manifest.as_bytes()) != digest {
        return Err(Error::ManifestDigest);
    }
    Ok(VerifiedManifest(parsed))
}

/// Verify a generated registry against the manifest and every embedded byte.
/// Intended for build acceptance and release validation, not every HTTP request.
/// # Errors
/// The registry differs from the manifest or its embedded bytes do not match their declared size and digest.
pub fn verify_embedded(assets: &[EmbeddedAsset], manifest: &str, digest: &str) -> Result<()> {
    let parsed = verify_manifest(manifest, digest)?;
    if parsed.files().len() != assets.len() {
        return Err(Error::EmbeddedLength);
    }
    for (record, asset) in parsed.files().iter().zip(assets) {
        if record.path != asset.path || record.content_type != asset.content_type {
            return Err(Error::EmbeddedMetadata);
        }
        let etag_digest = asset
            .etag
            .strip_prefix('"')
            .and_then(|quoted| quoted.strip_suffix('"'));
        if record.size != asset.bytes.len() as u64
            || etag_digest != Some(record.sha256.as_str())
            || record.sha256 != sha256(asset.bytes)
        {
            return Err(Error::EmbeddedBytes);
        }
    }
    Ok(())
}

/// Serve exact embedded resources. Empty path and `/` select `index.html`.
/// Unknown paths are 404, unsupported methods are 405; no SPA fallback is implicit.
/// HTML is never stored. Fingerprinted Vite assets are immutable; other resources
/// revalidate through a strong SHA-256 `ETag`.
/// The generated registry must be strictly path-sorted, as checked by `verify_embedded`.
#[must_use]
pub fn response(
    assets: &'static [EmbeddedAsset],
    path: &str,
    method: &Method,
    headers: &HeaderMap,
) -> Response<Bytes> {
    if method != Method::GET && method != Method::HEAD {
        return error_response(StatusCode::METHOD_NOT_ALLOWED, method);
    }
    let Some(path) = request_path(path) else {
        return error_response(StatusCode::NOT_FOUND, method);
    };
    let Ok(index) = assets.binary_search_by(|asset| asset.path.cmp(path.0)) else {
        return error_response(StatusCode::NOT_FOUND, method);
    };
    asset_response(&assets[index], method, headers)
}

/// Descriptor-bound reads for the build-time asset snapshot.
#[derive(Debug)]
struct AssetDirectory(File);

impl AssetDirectory {
    fn open(root: &Path) -> Result<Self> {
        if !root.is_absolute() {
            return Err(Error::RelativeDirectory);
        }
        if !root
            .components()
            .all(|component| matches!(component, Component::RootDir | Component::Normal(_)))
        {
            return Err(Error::UnsafeDirectory);
        }
        Ok(Self(open_directory(root)?))
    }

    fn read(&self, path: AssetPath<'_>) -> Result<Vec<u8>> {
        use rustix::fs::{FileType, Mode, OFlags, fstat, openat};
        let (directories, name) = path.0.rsplit_once('/').unwrap_or(("", path.0));
        let mut parent = None;
        for component in directories.split_terminator('/') {
            parent = Some(File::from(openat(
                parent.as_ref().unwrap_or(&self.0),
                component,
                directory_flags(),
                Mode::empty(),
            )?));
        }
        let file = File::from(openat(
            parent.as_ref().unwrap_or(&self.0),
            name,
            OFlags::RDONLY | OFlags::NOFOLLOW | OFlags::NONBLOCK | OFlags::CLOEXEC,
            Mode::empty(),
        )?);
        let metadata = fstat(&file)?;
        if FileType::from_raw_mode(metadata.st_mode) != FileType::RegularFile
            || metadata.st_nlink != 1
        {
            return Err(Error::UnsafeFile);
        }
        let length = u64::try_from(metadata.st_size).map_err(|_| Error::AssetBudget)?;
        if length > MAX_ASSET_BYTES {
            return Err(Error::AssetBudget);
        }
        let mut bytes = Vec::new();
        file.take(MAX_ASSET_BYTES + 1).read_to_end(&mut bytes)?;
        if bytes.len() as u64 > MAX_ASSET_BYTES {
            return Err(Error::AssetBudget);
        }
        Ok(bytes)
    }
}

fn directory_flags() -> rustix::fs::OFlags {
    use rustix::fs::OFlags;
    OFlags::RDONLY | OFlags::DIRECTORY | OFlags::NOFOLLOW | OFlags::CLOEXEC
}

fn open_directory(path: &Path) -> Result<File> {
    use rustix::fs::{Mode, open, openat};
    let mut fd = open("/", directory_flags(), Mode::empty())?;
    for component in path.components() {
        match component {
            Component::RootDir => (),
            Component::Normal(name) => fd = openat(&fd, name, directory_flags(), Mode::empty())?,
            Component::Prefix(_) | Component::CurDir | Component::ParentDir => {
                unreachable!("invariant: the directory path has already been validated")
            }
        }
    }
    Ok(File::from(fd))
}

#[derive(Clone, Copy)]
struct AssetPath<'a>(&'a str);

impl<'a> AssetPath<'a> {
    fn parse(path: &'a str) -> Result<Self> {
        if safe_relative(path) {
            Ok(Self(path))
        } else {
            Err(Error::UnsafePath)
        }
    }
}

fn request_path(path: &str) -> Option<AssetPath<'_>> {
    if path.is_empty() || path == "/" {
        Some(AssetPath("index.html"))
    } else {
        let path = path.strip_prefix('/').unwrap_or(path);
        safe_relative(path).then_some(AssetPath(path))
    }
}

pub(crate) fn sha256(bytes: &[u8]) -> String {
    crate::hexadecimal(&Sha256::digest(bytes))
}

fn base_response(status: StatusCode, content_type: &str, size: usize) -> Response<Bytes> {
    let mut builder = Response::builder()
        .status(status)
        .header(header::CONTENT_TYPE, content_type)
        .header(
            header::X_CONTENT_TYPE_OPTIONS,
            HeaderValue::from_static("nosniff"),
        )
        .header(
            header::REFERRER_POLICY,
            HeaderValue::from_static("same-origin"),
        );
    if status != StatusCode::NOT_MODIFIED {
        builder = builder.header(header::CONTENT_LENGTH, size.to_string());
    }
    builder
        .body(Bytes::new())
        .expect("constant HTTP headers are valid")
}

fn asset_response(asset: &EmbeddedAsset, method: &Method, headers: &HeaderMap) -> Response<Bytes> {
    let html = asset.content_type.starts_with("text/html");
    let etag = asset.etag;
    // If-None-Match is a wildcard field or a list with weak comparison.
    let unchanged = !html
        && headers.get_all(header::IF_NONE_MATCH).iter().any(|value| {
            value.to_str().is_ok_and(|value| {
                value.trim() == "*"
                    || value.split(',').any(|candidate| {
                        let candidate = candidate.trim();
                        candidate.strip_prefix("W/").unwrap_or(candidate) == etag
                    })
            })
        });
    let mut result = base_response(
        if unchanged {
            StatusCode::NOT_MODIFIED
        } else {
            StatusCode::OK
        },
        asset.content_type,
        asset.bytes.len(),
    );
    result.headers_mut().insert(
        header::CACHE_CONTROL,
        HeaderValue::from_static(if html {
            "no-store, max-age=0"
        } else if asset.immutable {
            "public, max-age=31536000, immutable"
        } else {
            "public, no-cache"
        }),
    );
    if !html {
        result
            .headers_mut()
            .insert(header::ETAG, HeaderValue::from_static(etag));
    }
    if method != Method::HEAD && !unchanged {
        *result.body_mut() = Bytes::from_static(asset.bytes);
    }
    result
}

fn error_response(status: StatusCode, method: &Method) -> Response<Bytes> {
    let message: &'static [u8] = if status == StatusCode::METHOD_NOT_ALLOWED {
        b"Method not allowed\n"
    } else if status == StatusCode::NOT_FOUND {
        b"Not found\n"
    } else {
        b"Internal server error\n"
    };
    let mut result = base_response(status, "text/plain; charset=utf-8", message.len());
    result
        .headers_mut()
        .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    if status == StatusCode::METHOD_NOT_ALLOWED {
        result
            .headers_mut()
            .insert(header::ALLOW, HeaderValue::from_static("GET, HEAD"));
    }
    if method != Method::HEAD {
        *result.body_mut() = Bytes::from_static(message);
    }
    result
}

#[cfg(test)]
#[path = "../../../../test/application/unit/web_assets/tests.rs"]
mod tests;
