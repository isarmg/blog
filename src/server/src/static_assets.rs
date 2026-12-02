use axum::{extract::Request, response::Response};
use blog_application::{
    hexadecimal,
    web_assets::identity::{BUILD_IDENTITY_FORMAT, BuildIdentity},
};

#[derive(Debug, thiserror::Error)]
pub enum AssetError {
    #[error("compiled build identity digest differs")]
    DigestMismatch,
    #[error("invalid compiled build identity JSON")]
    Json(#[from] serde_json::Error),
    #[error("compiled identity is not canonical")]
    NonCanonical,
    #[error("compiled identity differs from this product's compiled inputs")]
    InputMismatch,
    #[error("invalid compiled build contract")]
    BuildContract(#[source] blog_application::web_assets::identity::IdentityError),
    #[error("invalid embedded web assets")]
    WebAssets(#[from] blog_application::web_assets::Error),
}

include!(concat!(env!("OUT_DIR"), "/blog-browser-assets.rs"));

pub fn verify() -> Result<(), AssetError> {
    verify_identity()?;
    blog_application::web_assets::verify_embedded(ASSETS, MANIFEST, DIGEST)?;
    Ok(())
}

pub async fn serve(request: Request) -> Response {
    blog_application::web_assets::response(
        ASSETS,
        request.uri().path(),
        request.method(),
        request.headers(),
    )
    .map(axum::body::Body::from)
}

pub async fn entry(request: Request) -> Response {
    blog_application::web_assets::response(
        ASSETS,
        "/index.html",
        request.method(),
        request.headers(),
    )
    .map(axum::body::Body::from)
}

pub(crate) fn verify_identity() -> Result<(), AssetError> {
    verify_identity_bytes(BUILD_IDENTITY, BUILD_IDENTITY_SHA256)
}

fn verify_identity_bytes(bytes: &[u8], expected_sha256: &str) -> Result<(), AssetError> {
    use sha2::{Digest, Sha256};
    let digest = hexadecimal(&Sha256::digest(bytes));
    if digest != expected_sha256 {
        return Err(AssetError::DigestMismatch);
    }
    let identity: BuildIdentity = serde_json::from_slice(bytes)?;
    if serde_json::to_vec(&identity)? != bytes {
        return Err(AssetError::NonCanonical);
    }
    if !(identity.format == BUILD_IDENTITY_FORMAT
        && identity.product == env!("CARGO_PKG_NAME")
        && identity.version == env!("CARGO_PKG_VERSION")
        && identity.target == env!("BLOG_BUILD_TARGET")
        && identity.source_revision == env!("BLOG_SOURCE_REVISION")
        && identity.source_dirty_marker() == env!("BLOG_COMPILED_SOURCE_DIRTY")
        && identity.source_tree_marker() == env!("BLOG_COMPILED_SOURCE_TREE_SHA256")
        && identity.build_mode.as_str() == env!("BLOG_COMPILED_BUILD_MODE")
        && identity.web_assets_sha256 == DIGEST
        && identity.schema_sha256 == env!("BLOG_SCHEMA_SHA256")
        && identity.application_source_sha256 == env!("BLOG_APPLICATION_SOURCE_SHA256"))
    {
        return Err(AssetError::InputMismatch);
    }
    identity
        .validate_profile(cfg!(debug_assertions))
        .map_err(AssetError::BuildContract)
}

#[path = "../../../test/server/unit/static_assets/identity_tests.rs"]
#[cfg(test)]
mod identity_tests;
