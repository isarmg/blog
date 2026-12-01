//! Serialize the administrator session cookie at the HTTP boundary.
use crate::{admin_auth::AdministratorOriginMode, admin_core::Error};
use http::HeaderValue;

pub(super) fn session_cookie_name(
    product_id: &str,
    mode: AdministratorOriginMode,
) -> Result<String, Error> {
    require_product_id(product_id)?;
    let prefix = match mode {
        AdministratorOriginMode::ProductionHttps => "__Host-admin-",
        AdministratorOriginMode::LoopbackDevelopmentHttp => "admin-",
    };
    Ok(format!("{prefix}{product_id}-session"))
}

pub(super) fn session_set_cookie(
    name: &str,
    mode: AdministratorOriginMode,
    token: &str,
) -> HeaderValue {
    session_cookie(name, mode, token, "")
}

pub(super) fn session_clear_cookie(name: &str, mode: AdministratorOriginMode) -> HeaderValue {
    session_cookie(name, mode, "", "; Max-Age=0")
}

fn session_cookie(
    name: &str,
    mode: AdministratorOriginMode,
    token: &str,
    expiration: &str,
) -> HeaderValue {
    let secure = match mode {
        AdministratorOriginMode::ProductionHttps => "; Secure",
        AdministratorOriginMode::LoopbackDevelopmentHttp => "",
    };
    HeaderValue::from_str(&format!(
        "{name}={token}; Path=/; HttpOnly{secure}; SameSite=Strict{expiration}"
    ))
    .expect("invariant: the validated cookie name and generated session token are ASCII")
}

fn require_product_id(value: &str) -> Result<(), Error> {
    let bytes = value.as_bytes();
    if bytes.is_empty()
        || bytes.len() > 63
        || !bytes[0].is_ascii_lowercase()
        || !bytes
            .iter()
            .all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit() || *byte == b'-')
    {
        Err(Error::InvalidProductId)
    } else {
        Ok(())
    }
}
