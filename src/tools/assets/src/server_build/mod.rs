//! Coordinate source-bound native builds, from Web assets to the verified receipt.
mod artifact;
mod compiler;
mod error;
mod receipt;
mod source;

pub use error::NativeBuildError;
pub use receipt::verify;
pub use source::{SourceStamp, source_stamp};

type Result<T> = std::result::Result<T, NativeBuildError>;

use crate::layout;
use artifact::{path, private_receipt_directory, publish_bytes, read, validate_destination};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

/// Compilation profile and source binding accepted by the native producer.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum NativeMode {
    Development,
    Candidate,
    Release,
}

impl NativeMode {
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Development => "development",
            Self::Candidate => "candidate",
            Self::Release => "release",
        }
    }
}

#[derive(Clone, Copy, Debug, thiserror::Error)]
#[error("native build mode must be development, candidate or release")]
pub struct InvalidNativeMode;

impl std::str::FromStr for NativeMode {
    type Err = InvalidNativeMode;

    fn from_str(value: &str) -> std::result::Result<Self, Self::Err> {
        match value {
            "development" => Ok(Self::Development),
            "candidate" => Ok(Self::Candidate),
            "release" => Ok(Self::Release),
            _ => Err(InvalidNativeMode),
        }
    }
}

/// Stages selected by a native build command.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum BuildSelection {
    All,
    Web,
    Rust,
}

/// Parsed native command options.
#[derive(Clone, Copy, Debug)]
pub struct BuildRequest<'a> {
    pub config_path: Option<&'a str>,
    pub mode: NativeMode,
    pub selection: BuildSelection,
    pub requested_revision: Option<&'a str>,
}

const TARGET: &str = "x86_64-unknown-linux-gnu";

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Config {
    format: u8,
    web: WebConfig,
    rust: RustConfig,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct WebConfig {
    dist: String,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct RustConfig {
    manifest: String,
    package: String,
    binary: String,
    source_revision_env: String,
}

fn name(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 128
        && value
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || matches!(b, b'-' | b'_'))
}

/// Build frontend and backend, then bind the exact emitted resources to the executable.
pub fn build(options: &crate::Options, request: BuildRequest<'_>) -> Result<PathBuf> {
    let BuildRequest {
        config_path,
        mode,
        selection,
        requested_revision,
    } = request;
    let root = &options.root;
    let owner = crate::BuildLock::acquire(root)?;
    let config_file = path(root, config_path.unwrap_or("blog-assets.json"))?;
    let config: Config =
        serde_json::from_slice(&read(&config_file, 64 * 1024)?).map_err(|source| {
            NativeBuildError::DecodeConfig {
                path: config_file,
                source,
            }
        })?;
    if config.format != 1 || !name(&config.rust.package) || !name(&config.rust.binary) {
        return Err(NativeBuildError::InvalidConfig);
    }
    let variable = &config.rust.source_revision_env;
    if !((variable == "SOURCE_REVISION" || variable.ends_with("_SOURCE_REVISION"))
        && variable
            .bytes()
            .all(|b| b.is_ascii_uppercase() || b.is_ascii_digit() || b == b'_'))
    {
        return Err(NativeBuildError::InvalidRevisionVariable);
    }
    let web = root.join(layout::WEB);
    let manifest = path(root, &config.rust.manifest)?;
    let default_dist = path(&web, &config.web.dist)?;
    let selected = crate::Options {
        dist: Some(options.dist.clone().unwrap_or(default_dist)),
        ..options.clone()
    };
    let dist = crate::distribution(&selected)?;
    let stamp = source_stamp(root)?;
    let source = if mode != NativeMode::Development {
        if requested_revision.is_some_and(|value| value != stamp.source_revision) {
            return Err(NativeBuildError::RequestedRevision);
        }
        if mode == NativeMode::Release && stamp.source_dirty {
            return Err(NativeBuildError::DirtyRelease);
        }
        stamp.source_revision.clone()
    } else {
        if requested_revision.is_some_and(|value| value != "unbound") {
            return Err(NativeBuildError::DevelopmentRevision);
        }
        "unbound".into()
    };
    if selection != BuildSelection::Rust {
        crate::build_locked(&selected, &owner)?;
    }
    if selection == BuildSelection::Web {
        owner.release()?;
        return Ok(dist);
    }
    let receipt_directory = private_receipt_directory()?;
    let mut command = crate::cargo_command(root, &manifest, "build");
    command
        .args([
            "--package",
            &config.rust.package,
            "--bin",
            &config.rust.binary,
            "--target",
            TARGET,
            "--message-format=json-render-diagnostics",
        ])
        .env("BLOG_WEB_DIST", &dist)
        .env(variable, &source)
        .env("BLOG_BUILD_METADATA_DIR", receipt_directory.path())
        .env("BLOG_SOURCE_REVISION", &source)
        .env("BLOG_SOURCE_DIRTY", stamp.source_dirty.to_string())
        .env("BLOG_SOURCE_TREE_SHA256", &stamp.source_tree_sha256)
        .env("BLOG_BUILD_MODE", mode.as_str());
    if mode != NativeMode::Development {
        command.arg("--release");
    }
    if std::env::var_os("CARGO_BUILD_JOBS").is_none() {
        command.env("CARGO_BUILD_JOBS", "2");
    }
    if std::env::var_os("CARGO_PROFILE_DEV_DEBUG").is_none() {
        command.env("CARGO_PROFILE_DEV_DEBUG", "0");
    }
    let binary = compiler::native_binary(&mut command, &config.rust.binary)?;
    let receipt = receipt::read_compiled(
        receipt_directory.path(),
        &binary,
        &dist,
        &config.rust.package,
        &source,
        &stamp,
        mode,
    )?;
    if source_stamp(root)? != stamp {
        return Err(NativeBuildError::SourceChanged);
    }
    let destination = binary.with_file_name(format!(
        "{}.blog-assets.json",
        binary
            .file_name()
            .expect("invariant: canonical executable has a filename")
            .to_string_lossy()
    ));
    validate_destination(&destination)?;
    publish_bytes(
        &destination,
        &serde_json::to_vec(&receipt).expect("invariant: receipt fields serialize to JSON"),
    )?;
    if let Some(export) = std::env::var_os("BLOG_BUILD_METADATA_DIR") {
        artifact::export_metadata(receipt_directory.path(), Path::new(&export))?;
    }
    owner.release()?;
    Ok(binary)
}

#[cfg(test)]
#[path = "../../../../../test/tools/assets/unit/server_build.rs"]
mod tests;
