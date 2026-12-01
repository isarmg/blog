//! Bounded readers for untrusted administrator HTTP bodies, shared by both adapters.
use super::{RequestId, error};
use crate::admin_core::{ADMIN_BODY_MAX_BYTES, ADMIN_BODY_READERS_GLOBAL, ADMIN_BODY_TIMEOUT};
use crate::body_read::{ReadBodyError, bounded_bytes};
use axum::{
    body::Body,
    extract::Request,
    http::{HeaderMap, HeaderValue, StatusCode, header},
    response::Response,
};
use bytes::Bytes;
use serde::de::DeserializeOwned;
use std::sync::{Arc, OnceLock};
use tokio::sync::{Semaphore, SemaphorePermit, TryAcquireError};

#[derive(Clone)]
pub(super) struct BodyAdmission(Arc<Semaphore>);

impl Default for BodyAdmission {
    fn default() -> Self {
        static READERS: OnceLock<Arc<Semaphore>> = OnceLock::new();
        Self(
            READERS
                .get_or_init(|| Arc::new(Semaphore::new(ADMIN_BODY_READERS_GLOBAL)))
                .clone(),
        )
    }
}

#[derive(Clone, Copy)]
pub(super) enum Scope {
    Login,
    Management,
}

impl Scope {
    fn content_type(self) -> &'static str {
        match self {
            Self::Login => "auth.content_type_required",
            Self::Management => "admin.content_type_required",
        }
    }
    fn too_large(self) -> &'static str {
        match self {
            Self::Login => "auth.body_too_large",
            Self::Management => "admin.body_too_large",
        }
    }
    fn invalid(self) -> &'static str {
        match self {
            Self::Login => "auth.invalid_request",
            Self::Management => "admin.invalid_request",
        }
    }
}

impl BodyAdmission {
    fn acquire(&self, id: Option<&RequestId>) -> Result<SemaphorePermit<'_>, Box<Response>> {
        match self.0.try_acquire() {
            Ok(permit) => Ok(permit),
            Err(TryAcquireError::NoPermits) => {
                let mut response = error(
                    StatusCode::TOO_MANY_REQUESTS,
                    "auth.body_capacity",
                    true,
                    id,
                );
                response
                    .headers_mut()
                    .insert(header::RETRY_AFTER, HeaderValue::from_static("1"));
                Err(Box::new(response))
            }
            Err(TryAcquireError::Closed) => {
                unreachable!("invariant: body admission semaphore is never closed")
            }
        }
    }

    pub(super) async fn read_json<T: DeserializeOwned>(
        &self,
        request: Request,
        scope: Scope,
        id: Option<&RequestId>,
    ) -> Result<T, Box<Response>> {
        let bytes = self.read(request, scope, id).await?;
        serde_json::from_slice(&bytes)
            .map_err(|_| Box::new(error(StatusCode::BAD_REQUEST, scope.invalid(), false, id)))
    }

    async fn read(
        &self,
        request: Request,
        scope: Scope,
        id: Option<&RequestId>,
    ) -> Result<Bytes, Box<Response>> {
        require_json_content_type(request.headers(), scope, id)?;
        let _permit = self.acquire(id)?;
        read_bounded(request.into_body(), scope, id).await
    }
}

fn require_json_content_type(
    headers: &HeaderMap,
    scope: Scope,
    id: Option<&RequestId>,
) -> Result<(), Box<Response>> {
    let mut values = headers.get_all(header::CONTENT_TYPE).iter();
    let valid = match (values.next(), values.next()) {
        (Some(value), None) => value
            .to_str()
            .ok()
            .and_then(|value| value.parse::<mime::Mime>().ok())
            .is_some_and(|value| value.essence_str().eq_ignore_ascii_case("application/json")),
        _ => false,
    };
    if valid {
        Ok(())
    } else {
        Err(Box::new(error(
            StatusCode::UNSUPPORTED_MEDIA_TYPE,
            scope.content_type(),
            false,
            id,
        )))
    }
}

async fn read_bounded(
    body: Body,
    scope: Scope,
    id: Option<&RequestId>,
) -> Result<Bytes, Box<Response>> {
    match tokio::time::timeout(
        ADMIN_BODY_TIMEOUT,
        bounded_bytes(body, ADMIN_BODY_MAX_BYTES),
    )
    .await
    {
        Ok(Ok(bytes)) => Ok(bytes),
        Ok(Err(ReadBodyError::TooLarge)) => Err(Box::new(error(
            StatusCode::PAYLOAD_TOO_LARGE,
            scope.too_large(),
            false,
            id,
        ))),
        Ok(Err(ReadBodyError::Frame(_))) => Err(Box::new(error(
            StatusCode::BAD_REQUEST,
            scope.invalid(),
            false,
            id,
        ))),
        Err(_) => Err(Box::new(error(
            StatusCode::REQUEST_TIMEOUT,
            "auth.body_timeout",
            true,
            id,
        ))),
    }
}

#[path = "../../../../test/application/unit/admin_axum/body/tests.rs"]
#[cfg(test)]
mod tests;
