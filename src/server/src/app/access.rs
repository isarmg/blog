//! Admit requests and authenticate writers at the HTTP boundary.
use super::{AppError, AppState, absent};
use crate::{PRODUCT_ID, media};
use axum::{
    extract::{Request, State},
    http::{HeaderValue, header},
    middleware::Next,
    response::{IntoResponse, Response},
};
use blog_application::error::HttpStatus;
use std::{sync::Arc, time::Duration};

/// Concurrent write and bounded-wait capacity, independent of request identity.
pub(crate) struct PublicMutationCapacity {
    active: tokio::sync::Semaphore,
    admitted: tokio::sync::Semaphore,
}
impl Default for PublicMutationCapacity {
    fn default() -> Self {
        Self {
            active: tokio::sync::Semaphore::new(4),
            admitted: tokio::sync::Semaphore::new(36),
        }
    }
}
pub(super) async fn admit_public_mutation(
    State(capacity): State<Arc<PublicMutationCapacity>>,
    request: Request,
    next: Next,
) -> Response {
    if request.method() != axum::http::Method::POST {
        return next.run(request).await;
    }
    let _admission = match capacity.admitted.try_acquire() {
        Ok(permit) => permit,
        Err(tokio::sync::TryAcquireError::NoPermits) => {
            return AppError::Public(
                HttpStatus::ServiceUnavailable,
                "服务写入容量已满，请稍后重试",
            )
            .into_response();
        }
        Err(tokio::sync::TryAcquireError::Closed) => {
            unreachable!("invariant: public mutation admission is never closed")
        }
    };
    let Ok(execution) =
        tokio::time::timeout(Duration::from_secs(10), capacity.active.acquire()).await
    else {
        return AppError::Public(
            HttpStatus::ServiceUnavailable,
            "服务写入暂时繁忙，请稍后重试",
        )
        .into_response();
    };
    let _execution = execution.expect("invariant: public mutation execution is never closed");
    next.run(request).await
}

pub(super) async fn admit_request(
    State(scope): State<blog_application::server_runtime::WorkScope>,
    request: Request,
    next: Next,
) -> Response {
    if request
        .uri()
        .path()
        .strip_prefix("/media/")
        .is_some_and(|name| !media::is_media_filename(name))
    {
        return absent().into_response();
    }
    let Some(_admission) = scope.enter_request().await else {
        return AppError::Public(HttpStatus::ServiceUnavailable, "服务正在停止").into_response();
    };
    next.run(request).await
}

pub(super) async fn admin_gate(
    State(state): State<AppState>,
    mut request: Request,
    next: Next,
) -> Response {
    match blog_application::admin_axum::authenticate_request(
        &state.admin,
        request.headers(),
        request.uri(),
        request.method(),
        PRODUCT_ID,
        state.origin,
    )
    .await
    {
        Ok(identity) => {
            request.extensions_mut().insert(identity);
            let mut response = next.run(request).await;
            // A session cookie authorizes each response independently; caches
            // cannot replay the response once it expires or for another visitor.
            response
                .headers_mut()
                .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
            response
        }
        Err(response) => *response,
    }
}
