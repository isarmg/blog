//! Media HTTP routes and the write/deletion transaction coordinators.
use blog_application::admin_core::AuthenticatedIdentity;
use blog_application::error::HttpStatus;
mod formats;
mod references;
mod storage;

#[cfg(test)]
#[path = "../../../test/server/unit/media/performance.rs"]
mod performance;

pub(crate) use formats::{is_media_filename, is_media_image_path};
pub(crate) use storage::recover_deletions;

use axum::{
    Extension, Json, Router,
    body::{Body, Bytes},
    extract::{DefaultBodyLimit, Request, State},
    http::{HeaderMap, HeaderValue, Method, StatusCode, header},
    middleware::Next,
    response::Response,
    routing::post,
};
use blog_application::server_cli::ContractPath;
use serde::Deserialize;
use sqlx::Row;

use self::{
    formats::{MediaFilename, MediaKind},
    references::referenced,
    storage::{UploadedMedia, not_found, reconcile_deletion, recover_failed_deletion},
};
use crate::{ApiResult, AppError, AppState};

pub(crate) async fn serve_response(mut request: Request, next: Next) -> Response {
    if request.method() == Method::HEAD {
        request.headers_mut().remove(header::RANGE);
    }
    let (request, retry) = if request.method() == Method::GET
        && let Some(suffix) = requested_suffix(request.headers())
    {
        let (parts, body) = request.into_parts();
        let retry = Request::from_parts(parts.clone(), Body::empty());
        (Request::from_parts(parts, body), Some((suffix, retry)))
    } else {
        (request, None)
    };
    let mut response = next.clone().run(request).await;
    let size = response
        .headers()
        .get(header::CONTENT_RANGE)
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.rsplit_once('/'))
        .and_then(|(_, size)| size.parse::<u64>().ok());
    match (response.status(), size) {
        (StatusCode::PARTIAL_CONTENT, Some(0)) => {
            *response.status_mut() = StatusCode::RANGE_NOT_SATISFIABLE;
            response
                .headers_mut()
                .insert(header::CONTENT_RANGE, HeaderValue::from_static("bytes */0"));
            *response.body_mut() = Body::empty();
        }
        (StatusCode::RANGE_NOT_SATISFIABLE, Some(size)) if size > 0 => {
            // A suffix longer than the published file selects its entire extent.
            if let Some((suffix, mut retry)) = retry
                && suffix > size
            {
                retry
                    .headers_mut()
                    .insert(header::RANGE, HeaderValue::from_static("bytes=0-"));
                response = next.run(retry).await;
            }
        }
        _ => {}
    }
    // Only validated, content-addressed files reach this service. Failures must
    // remain retryable when a missing upload is subsequently published.
    if matches!(
        response.status(),
        StatusCode::OK | StatusCode::PARTIAL_CONTENT | StatusCode::NOT_MODIFIED
    ) {
        response.headers_mut().insert(
            header::CACHE_CONTROL,
            HeaderValue::from_static("public, max-age=31536000, immutable"),
        );
    }
    response
}

fn requested_suffix(headers: &HeaderMap) -> Option<u64> {
    let suffix = headers
        .get(header::RANGE)?
        .to_str()
        .ok()?
        .strip_prefix("bytes=-")?;
    if suffix.starts_with('0') || !suffix.bytes().all(|byte| byte.is_ascii_digit()) {
        return None;
    }
    suffix.parse().ok()
}

#[cfg(test)]
#[path = "../../../test/server/unit/media/ranges.rs"]
mod ranges;

struct MediaUpload {
    body: Bytes,
    filename: MediaFilename,
    original_name: Option<String>,
}

impl MediaUpload {
    fn parse(kind: MediaKind, headers: &HeaderMap, body: Bytes) -> Result<Self, AppError> {
        use sha2::{Digest, Sha256};
        let original_name = headers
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
            .transpose()?;
        if body.is_empty() || body.len() > kind.max_bytes() {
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
    headers: HeaderMap,
    body: Bytes,
) -> ApiResult<UploadedMedia> {
    let tasks = state.scope.commit_tasks.clone();
    tasks
        .try_spawn(async move {
            let _operation = state.media_operations.lock().await;
            // Serializing parsing also bounds the blocking work for large uploads.
            let upload =
                tokio::task::spawn_blocking(move || MediaUpload::parse(kind, &headers, body))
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
        })?
        .await
        .map_err(|source| AppError::Task {
            message: "媒体保存失败",
            source,
        })?
        .map(Json)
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
) -> ApiResult<serde_json::Value> {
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
            let path: Option<String> = row.try_get("path")?;
            let kind: Option<String> = row.try_get("type")?;
            let storage: Option<String> = row.try_get("store_type")?;
            let filename = path
                .as_deref()
                .and_then(|path| path.strip_prefix("/media/").and_then(MediaFilename::parse))
                .filter(|filename| {
                    kind.as_deref() == Some(filename.format().kind().resource_type())
                })
                .filter(|_| storage.as_deref() == Some("local"))
                .ok_or(AppError::Public(
                    HttpStatus::Conflict,
                    "仅可删除本站上传的图片或视频",
                ))?;
            let path = filename.path();
            if path != input.path {
                return Err(AppError::Public(
                    HttpStatus::Conflict,
                    "文件记录已经改变，请刷新后重试",
                ));
            }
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
            Ok(Json(serde_json::json!({"deleted":true})))
        })?
        .await
        .map_err(|source| AppError::Task {
            message: "媒体删除失败",
            source,
        })?
}
