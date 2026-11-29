use std::{io, path::PathBuf};

/// Failures while accepting source files and their provenance receipts.
#[derive(Debug, thiserror::Error)]
pub enum InventoryError {
    #[error("invalid relative source path {path}")]
    RelativePath {
        path: PathBuf,
        #[source]
        source: io::Error,
    },
    #[error("inspect source path {path}")]
    InspectPath {
        path: PathBuf,
        #[source]
        source: io::Error,
    },
    #[error("read source {path}")]
    Read {
        path: PathBuf,
        #[source]
        source: io::Error,
    },
    #[error("enumerate source directory {path}")]
    EnumerateSource {
        path: PathBuf,
        #[source]
        source: io::Error,
    },
    #[error("snapshot source inputs under {path}")]
    SnapshotSource {
        path: PathBuf,
        #[source]
        source: io::Error,
    },
    #[error("parse source receipt {path}")]
    Receipt {
        path: PathBuf,
        #[source]
        source: serde_json::Error,
    },
    #[error("source receipt is missing {0}")]
    MissingEvidence(&'static str),
    #[error("maintained source requires ownership and a local modification record")]
    Ownership,
    #[error("original source evidence differs from its recorded digest: {0}")]
    OriginalEvidenceChanged(String),
    #[error("historical source package identity changed")]
    OriginalIdentityChanged,
    #[error("original license and copyright notices must be preserved")]
    LicenseChanged,
    #[error("embedded Web builder requires ORIGIN.json")]
    MissingBuilderOrigin,
    #[error("builder is outside its repository layout")]
    BuilderLayout,
    #[error("Web builder must be the repository-maintained blog-assets implementation")]
    BuilderIdentity,
    #[error(
        "builder executable is stale or differs from vendored source ({0}); rebuild src/tools/assets with --locked"
    )]
    StaleBuilder(String),
}
