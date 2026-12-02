//! Media HTTP routes and the write/deletion transaction coordinators.
use blog_application::admin_core::AuthenticatedIdentity;
use blog_application::error::HttpStatus;
mod formats;
mod references;
mod serve;
mod storage;

#[cfg(test)]
#[path = "../../../../test/server/unit/media/performance.rs"]
mod performance;

pub(crate) use formats::{is_media_filename, is_media_image_path};
pub(crate) use serve::serve_response;
pub(crate) use storage::recover_deletions;

use axum::{
    Extension, Json, Router,
    body::Bytes,
    extract::{DefaultBodyLimit, FromRequest, Request, State, rejection::BytesRejection},
    http::{HeaderMap, HeaderValue, StatusCode, header},
    response::{IntoResponse, Response},
    routing::post,
};
use blog_application::server_cli::ContractPath;
use serde::Deserialize;
use sqlx::Row;
use std::{sync::Arc, time::Duration};
use tokio::sync::{Semaphore, TryAcquireError};

use self::{
    formats::{MediaFilename, MediaKind},
    references::referenced,
    storage::{UploadedMedia, not_found, reconcile_deletion, recover_failed_deletion},
};
use crate::{ApiResult, AppError, AppState, DeletionReceipt};

pub(crate) const UPLOAD_TIMEOUT: Duration = Duration::from_secs(120);

pub(crate) fn upload_slots() -> Arc<Semaphore> {
    Arc::new(Semaphore::new(2))
}

#[derive(Debug, thiserror::Error)]
enum UploadError {
    #[error(transparent)]
    Body(#[from] BytesRejection),
    #[error("媒体上传接收超时")]
    Timeout(#[source] tokio::time::error::Elapsed),
    #[error(transparent)]
    Operation(#[from] AppError),
}

impl IntoResponse for UploadError {
    fn into_response(self) -> Response {
        match self {
            Self::Body(rejection) => rejection.into_response(),
            Self::Operation(error) => error.into_response(),
            Self::Timeout(_) => {
                use blog_application::error::{ErrorCode, ErrorEnvelope};
                let mut error = ErrorEnvelope::with_code(
                    ErrorCode::new("request_timeout").expect("static code"),
                    self.to_string(),
                );
                error.retryable = true;
                (
                    StatusCode::REQUEST_TIMEOUT,
                    [(header::CONNECTION, HeaderValue::from_static("close"))],
                    Json(error),
                )
                    .into_response()
            }
        }
    }
}

struct MediaUpload {
    body: Bytes,
    filename: MediaFilename,
    original_name: Option<String>,
}

impl MediaUpload {
    fn parse(
        kind: MediaKind,
        original_name: Option<String>,
        body: Bytes,
    ) -> Result<Self, AppError> {
        use sha2::{Digest, Sha256};
        if body.is_empty() {
            return Err(crate::invalid("媒体大小无效"));
        }
        let format = kind
            .detect(&body)
            .ok_or_else(|| crate::invalid(kind.invalid_format_message()))?;
        let filename = MediaFilename::from_digest(Sha256::digest(&body).into(), format);
        Ok(Self {
            body,
            filename,
            original_name,
        })
    }
}

fn original_name(headers: &HeaderMap) -> Result<Option<String>, AppError> {
    headers
        .get("x-file-name")
        .map(|value| {
            let value = value.to_str().map_err(AppError::FileNameHeader)?;
            let value = percent_encoding::percent_decode_str(value)
                .decode_utf8()
                .map_err(AppError::FileNameEncoding)?;
            if value.len() > 200 || value.contains('/') || value.contains('\\') {
                return Err(crate::invalid("文件名无效"));
            }
            Ok(value.into_owned())
        })
        .transpose()
}

pub fn admin_routes() -> Router<AppState> {
    let upload_route = |kind: MediaKind| {
        post(upload).layer((Extension(kind), DefaultBodyLimit::max(kind.max_bytes())))
    };
    Router::new()
        .route("/api/v1/content/upload", upload_route(MediaKind::Image))
        .route(
            "/api/v1/content/upload-video",
            upload_route(MediaKind::Video),
        )
        .route(
            "/api/v1/content/resources/{id}",
            axum::routing::delete(delete_resource),
        )
}

async fn upload(
    State(state): State<AppState>,
    Extension(identity): Extension<AuthenticatedIdentity>,
    Extension(kind): Extension<MediaKind>,
    request: Request,
) -> Result<Json<UploadedMedia>, UploadError> {
    // Acquire capacity before buffering the request. Keep it owned by the
    // detached task once publication starts, including after client cancellation.
    let permit = match Arc::clone(&state.upload_slots).try_acquire_owned() {
        Ok(permit) => permit,
        Err(TryAcquireError::NoPermits) => {
            return Err(AppError::Public(
                HttpStatus::ServiceUnavailable,
                "媒体上传暂时繁忙，请稍后重试",
            )
            .into());
        }
        Err(TryAcquireError::Closed) => {
            unreachable!("invariant: media upload slots are never closed")
        }
    };
    let original_name = original_name(request.headers())?;
    let body = tokio::time::timeout(UPLOAD_TIMEOUT, Bytes::from_request(request, &()))
        .await
        .map_err(UploadError::Timeout)??;
    let tasks = state.scope.commit_tasks.clone();
    let result = tasks
        .try_spawn(async move {
            let _permit = permit;
            let _operation = state.media_operations.lock().await;
            // Serializing parsing also bounds the blocking work for large uploads.
            let upload =
                tokio::task::spawn_blocking(move || MediaUpload::parse(kind, original_name, body))
                    .await
                    .map_err(|source| AppError::Task {
                        message: "媒体校验失败",
                        source,
                    })??;
            let mut transaction = crate::content::begin_mutation(&state.pool, &identity).await?;
            let author = crate::site_author_id(&mut *transaction).await?;
            let result = storage::save(&state, &mut transaction, upload, author).await?;
            transaction.commit().await?;
            Ok::<_, AppError>(result)
        })
        .map_err(AppError::Stopping)?
        .await
        .map_err(|source| AppError::Task {
            message: "媒体保存失败",
            source,
        })??;
    Ok(Json(result))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct DeleteResourceInput {
    path: String,
}

async fn delete_resource(
    State(state): State<AppState>,
    Extension(identity): Extension<AuthenticatedIdentity>,
    ContractPath(id): ContractPath<i64>,
    crate::ContractJson(input): crate::ContractJson<DeleteResourceInput>,
) -> ApiResult<DeletionReceipt> {
    let owned = state.clone();
    state
        .scope
        .commit_tasks
        .try_spawn(async move {
            let _operation = owned.media_operations.lock().await;
            let mut transaction = crate::content::begin_mutation(&owned.pool, &identity).await?;
            let row = sqlx::query("SELECT path,type,store_type FROM resource WHERE id=?")
                .bind(id)
                .fetch_optional(&mut *transaction)
                .await?
                .ok_or_else(crate::absent)?;
            let path: Option<&str> = row.try_get("path")?;
            let kind: Option<&str> = row.try_get("type")?;
            let storage: Option<&str> = row.try_get("store_type")?;
            let filename = path
                .and_then(|path| path.strip_prefix("/media/").and_then(MediaFilename::parse))
                .filter(|filename| kind == Some(filename.format().kind().resource_type()))
                .filter(|_| storage == Some("local"))
                .ok_or(AppError::Public(
                    HttpStatus::Conflict,
                    "仅可删除本站上传的图片或视频",
                ))?;
            if path != Some(input.path.as_str()) {
                return Err(AppError::Public(
                    HttpStatus::Conflict,
                    "文件记录已经改变，请刷新后重试",
                ));
            }
            drop(row);
            if referenced(&mut transaction, &filename).await? {
                return Err(AppError::Public(
                    HttpStatus::Conflict,
                    "媒体仍被站内内容引用，请先移除引用",
                ));
            }
            let media = owned.media.clone();
            let name = filename.clone();
            let (directory, moved) = tokio::task::spawn_blocking(move || {
                use blog_application::fs_safety::{NoClobberPublish, PrivateDirectory};
                let directory = std::sync::Arc::new(PrivateDirectory::open_existing(media)?);
                let moved = NoClobberPublish::publish(
                    &directory,
                    &name.entry_name().as_relative(),
                    &name.deletion_name().as_relative(),
                );
                Ok::<_, blog_application::fs_safety::Error>((directory, moved))
            })
            .await
            .map_err(|source| AppError::Task {
                message: "媒体删除失败",
                source,
            })??;
            let deletion = async {
                match moved {
                    Ok(()) => {}
                    // A row whose upload has already disappeared can still be removed.
                    Err(error) if not_found(&error) => {}
                    Err(error) => return Err(error.into()),
                }
                sqlx::query("DELETE FROM resource WHERE id=?")
                    .bind(id)
                    .execute(&mut *transaction)
                    .await?;
                Ok::<_, AppError>(())
            }
            .await;
            if let Err(operation) = deletion {
                if let Err(rollback) = transaction.rollback().await {
                    return Err(AppError::DeletionRollback {
                        operation: Box::new(operation),
                        rollback,
                    });
                }
                return Err(
                    recover_failed_deletion(&owned.pool, &directory, &filename, operation).await,
                );
            }
            if let Err(error) = transaction.commit().await {
                return Err(recover_failed_deletion(
                    &owned.pool,
                    &directory,
                    &filename,
                    error.into(),
                )
                .await);
            }
            reconcile_deletion(&owned.pool, &directory, &filename).await?;
            Ok(Json(DeletionReceipt::CONFIRMED))
        })?
        .await
        .map_err(|source| AppError::Task {
            message: "媒体删除失败",
            source,
        })?
}
