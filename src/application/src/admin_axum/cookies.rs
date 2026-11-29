//! Serialize the administrator session cookie at the HTTP boundary.
use crate::{admin_auth::AdministratorOriginMode, admin_core::Error};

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
    product_id: &str,
    mode: AdministratorOriginMode,
    token: &str,
) -> Result<String, Error> {
    if !crate::admin_auth::is_token_shape(token) {
        return Err(Error::InvalidSessionToken);
    }
    let name = session_cookie_name(product_id, mode)?;
    let secure = match mode {
        AdministratorOriginMode::ProductionHttps => "; Secure",
        AdministratorOriginMode::LoopbackDevelopmentHttp => "",
    };
    Ok(format!(
        "{name}={token}; Path=/; HttpOnly{secure}; SameSite=Strict"
    ))
}

pub(super) fn session_clear_cookie(
    product_id: &str,
    mode: AdministratorOriginMode,
) -> Result<String, Error> {
    let name = session_cookie_name(product_id, mode)?;
    let secure = match mode {
        AdministratorOriginMode::ProductionHttps => "; Secure",
        AdministratorOriginMode::LoopbackDevelopmentHttp => "",
    };
    Ok(format!(
        "{name}=; Path=/; HttpOnly{secure}; SameSite=Strict; Max-Age=0"
    ))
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
