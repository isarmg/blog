//! HTTP values parsed once before content operations begin.
use axum::http::{HeaderMap, header::ToStrError};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

#[derive(Debug, thiserror::Error)]
pub enum IdempotencyKeyError {
    #[error("request key header is not ASCII")]
    Header(#[source] ToStrError),
    #[error("request key must contain 1 to 128 visible ASCII bytes")]
    Invalid,
}

pub(super) struct IdempotencyKey<'a>(&'a str);

impl<'a> IdempotencyKey<'a> {
    pub(super) fn from_headers(
        headers: &'a HeaderMap,
    ) -> Result<Option<Self>, IdempotencyKeyError> {
        let Some(value) = headers.get("Idempotency-Key") else {
            return Ok(None);
        };
        let key = value.to_str().map_err(IdempotencyKeyError::Header)?;
        if key.is_empty() || key.len() > 128 || !key.bytes().all(|byte| byte.is_ascii_graphic()) {
            return Err(IdempotencyKeyError::Invalid);
        }
        Ok(Some(Self(key)))
    }

    pub(super) fn as_str(&self) -> &str {
        self.0
    }

    pub(super) fn bind_payload(self, payload: &impl Serialize) -> IdempotentRequest<'a> {
        let encoded = serde_json::to_vec(payload)
            .expect("invariant: idempotency payloads contain only serializable fields");
        IdempotentRequest {
            key: self,
            hash: Sha256::digest(encoded).into(),
        }
    }
}

pub(super) struct IdempotentRequest<'a> {
    pub(super) key: IdempotencyKey<'a>,
    pub(super) hash: [u8; 32],
}

#[derive(Deserialize, Serialize)]
#[serde(try_from = "String")]
pub(super) struct ShortContent(String);

#[derive(Debug, thiserror::Error)]
#[error("内容应为 1 至 1024 字")]
pub(super) struct ShortContentError;

impl TryFrom<String> for ShortContent {
    type Error = ShortContentError;

    fn try_from(raw: String) -> Result<Self, Self::Error> {
        const MAX_CHARACTERS: usize = 1024;
        let content = raw.trim();
        let bytes = content.len();
        // A Unicode scalar takes one to four UTF-8 bytes.
        if bytes == 0
            || bytes > MAX_CHARACTERS * char::MAX.len_utf8()
            || (bytes > MAX_CHARACTERS && content.chars().count() > MAX_CHARACTERS)
        {
            return Err(ShortContentError);
        }
        Ok(Self(if bytes == raw.len() {
            raw
        } else {
            content.to_owned()
        }))
    }
}

impl ShortContent {
    pub(super) fn as_str(&self) -> &str {
        &self.0
    }
}

#[path = "../../../../test/server/unit/content/input.rs"]
#[cfg(test)]
mod tests;
