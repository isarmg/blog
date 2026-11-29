//! Public article reads, password verification, and bounded password work.
use super::{ArticleAudience, ArticleDetail, load_article};
use crate::{ApiResult, AppError, AppState, absent, invalid};
use axum::{Json, extract::State};
use blog_application::{
    admin_auth::{Password, verify_password},
    error::HttpStatus,
    server_cli::ContractPath as Path,
};
use serde::{Deserialize, Serialize};
use std::{sync::Arc, time::Duration};
use tokio::sync::Semaphore;

pub(super) async fn public_article(
    State(state): State<AppState>,
    Path(id): Path<i64>,
) -> ApiResult<ArticleDetail> {
    let article = load_article(&state.pool, id, ArticleAudience::Public).await?;
    sqlx::query("UPDATE article SET view_count=view_count+1 WHERE id=?")
        .bind(id)
        .execute(&state.pool)
        .await?;
    Ok(Json(article))
}

#[derive(Serialize, sqlx::FromRow)]
pub(super) struct ArticleAccess {
    password_required: i64,
    tips: Option<String>,
}
pub(super) async fn article_access(
    State(state): State<AppState>,
    Path(id): Path<i64>,
) -> ApiResult<ArticleAccess> {
    Ok(Json(sqlx::query_as::<_,ArticleAccess>("SELECT CASE WHEN password IS NULL THEN 0 ELSE 1 END AS password_required,tips FROM article WHERE id=? AND deleted=0 AND (view_status=1 OR password IS NOT NULL)")
        .bind(id).fetch_optional(&state.pool).await?.ok_or_else(absent)?))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct UnlockRequest {
    password: String,
}
pub(super) async fn unlock_article(
    State(state): State<AppState>,
    Path(id): Path<i64>,
    crate::ContractJson(input): crate::ContractJson<UnlockRequest>,
) -> ApiResult<ArticleDetail> {
    if input.password.len() > 1024 {
        return Err(invalid("访问密码无效"));
    }
    let stored: String = sqlx::query_scalar(
        "SELECT password FROM article WHERE id=? AND deleted=0 AND password IS NOT NULL",
    )
    .bind(id)
    .fetch_optional(&state.pool)
    .await?
    .ok_or_else(absent)?;
    let (allowed, stored) = run_password_job(
        &state.password_slots,
        "密码验证暂时繁忙",
        "密码验证失败",
        move || (verify_password(&input.password, &stored), stored),
    )
    .await?;
    if !allowed {
        return Err(AppError::Public(HttpStatus::Forbidden, "访问密码错误"));
    }
    // Recheck access after waiting/hashing, and read the body under the same
    // writer boundary so a concurrent password change cannot expose new content.
    let mut transaction = state.pool.begin_with("BEGIN IMMEDIATE").await?;
    let changed = sqlx::query(
        "UPDATE article SET view_count=view_count+1 WHERE id=? AND deleted=0 AND password=?",
    )
    .bind(id)
    .bind(stored)
    .execute(&mut *transaction)
    .await?;
    if changed.rows_affected() != 1 {
        return Err(AppError::Public(
            HttpStatus::Forbidden,
            "文章访问权限已变更，请重试",
        ));
    }
    let article = load_article(&mut *transaction, id, ArticleAudience::Administrator).await?;
    transaction.commit().await?;
    Ok(Json(article))
}

async fn run_password_job<T: Send + 'static>(
    slots: &Arc<Semaphore>,
    busy_message: &'static str,
    failure_message: &'static str,
    work: impl FnOnce() -> T + Send + 'static,
) -> Result<T, AppError> {
    let permit = tokio::time::timeout(Duration::from_secs(2), Arc::clone(slots).acquire_owned())
        .await
        .map_err(|source| AppError::Busy {
            message: busy_message,
            source,
        })?
        .expect("invariant: password semaphore is never closed");
    // The blocking job, not the request, owns the permit through completion.
    tokio::task::spawn_blocking(move || {
        let _permit = permit;
        work()
    })
    .await
    .map_err(|source| AppError::Task {
        message: failure_message,
        source,
    })
}

pub(super) async fn hash_article_password(
    slots: &Arc<Semaphore>,
    password: Option<&str>,
) -> Result<Option<String>, AppError> {
    let Some(password) = password else {
        return Ok(None);
    };
    let password = Password::new(password).map_err(AppError::InvalidPassword)?;
    run_password_job(
        slots,
        "密码计算暂时繁忙",
        "密码计算失败",
        move || password.hash(),
    )
    .await?
    .map(Some)
    .map_err(AppError::Password)
}
