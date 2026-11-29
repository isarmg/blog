//! Optional media selected by the site owner, never bundled fallback assets.
use crate::{AppError, invalid};
use serde::{Deserialize, Serialize};
use url::Url;

macro_rules! site_media {
    ($($field:ident),+ $(,)?) => {
        #[derive(Default, Deserialize, Serialize)]
        #[serde(deny_unknown_fields)]
        pub(super) struct SiteMedia {
            $($field: Option<String>,)+
        }

        impl SiteMedia {
            pub(super) fn normalize(&mut self) -> Result<(), AppError> {
                $(normalize_url(&mut self.$field)?;)+
                Ok(())
            }
        }
    };
}

site_media! {
    logo,
    journey_background,
    journal_background,
    guestbook_background,
    love_letter_background,
    love_moments_cover,
    love_photos_cover,
    love_wishes_cover,
    toolbox_background,
    toolbox_video,
}

pub(super) fn normalize_url(field: &mut Option<String>) -> Result<(), AppError> {
    let Some(raw) = field.as_deref() else {
        return Ok(());
    };
    let value = validate_url(raw)?;
    if value.is_empty() {
        *field = None;
    } else if value.len() != raw.len() {
        *field = Some(value.to_owned());
    }
    Ok(())
}

fn validate_url(value: &str) -> Result<&str, AppError> {
    if value.chars().any(char::is_control) {
        return Err(invalid("媒体地址无效"));
    }
    let value = value.trim();
    if value.is_empty() {
        return Ok(value);
    }
    if value.len() > 2048 || value.contains('\\') || value.starts_with("//") {
        return Err(invalid("媒体地址无效"));
    }
    let parsed = if value.starts_with('/') {
        Url::parse("https://site.invalid/")
            .expect("static URL")
            .join(value)
    } else if value.split_once("://").is_some_and(|(scheme, _)| {
        scheme.eq_ignore_ascii_case("http") || scheme.eq_ignore_ascii_case("https")
    }) {
        Url::parse(value)
    } else {
        return Err(invalid("媒体地址必须是 HTTP(S) 或站点绝对路径"));
    }
    .map_err(AppError::MediaUrl)?;
    if !matches!(parsed.scheme(), "http" | "https") || !parsed.has_host() {
        return Err(invalid("媒体地址无效"));
    }
    Ok(value)
}

pub(super) fn normalize_covers(field: &mut Option<String>) -> Result<(), AppError> {
    let Some(raw) = field.as_deref() else {
        return Ok(());
    };
    let value = raw.trim();
    if value.is_empty() {
        *field = None;
        return Ok(());
    }
    if value.starts_with('[') {
        let urls = serde_json::from_str::<Vec<String>>(value).map_err(AppError::MediaCovers)?;
        for url in &urls {
            validate_url(url)?;
        }
    } else {
        for url in value.lines() {
            validate_url(url)?;
        }
    }
    if value.len() != raw.len() {
        *field = Some(value.to_owned());
    }
    Ok(())
}
