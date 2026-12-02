use std::{io, path::PathBuf};

/// Failures while reading and hashing source files.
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
    #[error("source receipt is missing Web package-lock.json")]
    MissingWebLock,
    #[error(
        "builder executable is stale or differs from vendored source ({0}); rebuild src/tools/assets with --locked"
    )]
    StaleBuilder(String),
}
