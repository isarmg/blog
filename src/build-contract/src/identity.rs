//! Canonical build identity emitted at compilation and checked at startup.

use crate::{is_git_revision_hex, is_sha256_hex};

pub const BUILD_IDENTITY_FORMAT: &str = "blog-build-v1";

#[derive(Debug, thiserror::Error)]
#[error("invalid build mode")]
pub struct InvalidBuildMode;

#[derive(Debug, thiserror::Error)]
pub enum IdentityError {
    #[error("unsupported build identity format")]
    Format,
    #[error("invalid Web, schema or application source digest")]
    Digest,
    #[error("build mode does not match the compilation profile")]
    Profile,
    #[error("source revision does not match the build mode")]
    Revision,
    #[error("source stamp must be complete or explicitly unavailable")]
    IncompleteSourceStamp,
    #[error("invalid source tree hash")]
    SourceTreeHash,
    #[error("bound builds require the actual source stamp")]
    MissingSourceStamp,
    #[error("release requires clean source")]
    DirtyRelease,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq, serde::Deserialize, serde::Serialize)]
#[serde(rename_all = "lowercase")]
pub enum BuildMode {
    Development,
    Candidate,
    Release,
}

impl BuildMode {
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Development => "development",
            Self::Candidate => "candidate",
            Self::Release => "release",
        }
    }
}

impl std::str::FromStr for BuildMode {
    type Err = InvalidBuildMode;

    fn from_str(value: &str) -> Result<Self, Self::Err> {
        match value {
            "development" => Ok(Self::Development),
            "candidate" => Ok(Self::Candidate),
            "release" => Ok(Self::Release),
            _ => Err(InvalidBuildMode),
        }
    }
}

/// Field names and order determine the byte representation bound to the binary.
#[derive(Debug, serde::Serialize, serde::Deserialize)]
#[serde(deny_unknown_fields)]
pub struct BuildIdentity {
    pub format: String,
    pub product: String,
    pub version: String,
    pub source_revision: String,
    pub target: String,
    pub web_assets_sha256: String,
    pub source_dirty: Option<bool>,
    pub source_tree_sha256: Option<String>,
    pub build_mode: BuildMode,
    pub schema_sha256: String,
    #[serde(rename = "core_source_sha256")]
    pub application_source_sha256: String,
}

impl BuildIdentity {
    /// Validate the wire contract independently of the process consuming it.
    ///
    /// # Errors
    /// The identity format, digests or source binding are invalid.
    pub fn validate(&self) -> Result<(), IdentityError> {
        if self.format != BUILD_IDENTITY_FORMAT {
            return Err(IdentityError::Format);
        }
        if ![
            &self.web_assets_sha256,
            &self.schema_sha256,
            &self.application_source_sha256,
        ]
        .into_iter()
        .all(|digest| is_sha256_hex(digest))
        {
            return Err(IdentityError::Digest);
        }
        let stamped = match (self.source_dirty, self.source_tree_sha256.as_deref()) {
            (None, None) => false,
            (Some(_), Some(tree)) if is_sha256_hex(tree) => true,
            (Some(_), Some(_)) => return Err(IdentityError::SourceTreeHash),
            _ => return Err(IdentityError::IncompleteSourceStamp),
        };
        match self.build_mode {
            BuildMode::Development => {
                if self.source_revision != "unbound" {
                    return Err(IdentityError::Revision);
                }
            }
            BuildMode::Candidate | BuildMode::Release => {
                if !is_git_revision_hex(&self.source_revision) {
                    return Err(IdentityError::Revision);
                }
                if !stamped {
                    return Err(IdentityError::MissingSourceStamp);
                }
                if self.build_mode == BuildMode::Release && self.source_dirty != Some(false) {
                    return Err(IdentityError::DirtyRelease);
                }
            }
        }
        Ok(())
    }

    /// Validate an identity at a boundary that knows the actual build profile.
    ///
    /// # Errors
    /// The wire contract or its relationship to the build profile is invalid.
    pub fn validate_profile(&self, debug: bool) -> Result<(), IdentityError> {
        if debug != (self.build_mode == BuildMode::Development) {
            return Err(IdentityError::Profile);
        }
        self.validate()
    }

    #[must_use]
    pub fn source_dirty_marker(&self) -> &'static str {
        match self.source_dirty {
            Some(true) => "true",
            Some(false) => "false",
            None => "unknown",
        }
    }

    #[must_use]
    pub fn source_tree_marker(&self) -> &str {
        self.source_tree_sha256.as_deref().unwrap_or("unbound")
    }
}

#[cfg(test)]
#[path = "../../../test/build-contract/unit/identity.rs"]
mod tests;
