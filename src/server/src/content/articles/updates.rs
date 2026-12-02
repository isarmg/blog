//! Article updates and their idempotent writes.
use super::require_public_article;
use crate::content::{
    PageQuery, PageResult, begin_mutation, finish_delete,
    input::{IdempotencyKey, ShortContent},
};
use crate::{ApiResult, AppError, AppState, DeletionReceipt, absent, invalid};
use axum::{Json, extract::State, http::HeaderMap};
use blog_application::{
    admin_core::AuthenticatedIdentity,
    error::HttpStatus,
    server_cli::{ContractPath as Path, ContractQuery as Query},
};
use serde::{Deserialize, Serialize};

#[derive(Serialize, sqlx::FromRow)]
pub(super) struct ArticleUpdate {
    id: i64,
    content: String,
    create_time: Option<String>,
}

pub(super) async fn list_public(
    State(state): State<AppState>,
    Path(article_id): Path<i64>,
) -> ApiResult<Vec<ArticleUpdate>> {
    let mut transaction = state.pool.begin().await?;
    require_public_article(&mut transaction, article_id).await?;
    let updates = sqlx::query_as(
        "SELECT id,content,create_time FROM wei_yan WHERE type='news' AND source=? AND is_public=1
         ORDER BY create_time DESC,id DESC LIMIT 100",
    )
    .bind(article_id)
    .fetch_all(&mut *transaction)
    .await?;
    transaction.commit().await?;
    Ok(Json(updates))
}
pub(super) async fn list_admin(
    State(state): State<AppState>,
    Path(article_id): Path<i64>,
    Query(query): Query<PageQuery>,
) -> ApiResult<PageResult<ArticleUpdate>> {
    let pagination = query.admin_bounds();
    let transaction = state.pool.begin().await?;
    let count = sqlx::query_scalar(
        "SELECT (SELECT COUNT(*) FROM wei_yan WHERE type='news' AND source=article.id)
         FROM article WHERE id=? AND deleted=0",
    )
    .bind(article_id);
    let rows = sqlx::query_as(
        "SELECT id,content,create_time FROM wei_yan WHERE type='news' AND source=?
         ORDER BY create_time DESC,id DESC LIMIT ? OFFSET ?",
    )
    .bind(article_id);
    pagination.fetch(transaction, count, rows).await.map(Json)
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct ArticleUpdateInput {
    content: ShortContent,
    create_time: Option<String>,
}
pub(super) async fn create(
    State(state): State<AppState>,
    axum::Extension(identity): axum::Extension<AuthenticatedIdentity>,
    Path(article_id): Path<i64>,
    headers: HeaderMap,
    crate::ContractJson(input): crate::ContractJson<ArticleUpdateInput>,
) -> ApiResult<ArticleUpdate> {
    let idempotency_key = IdempotencyKey::from_headers(&headers)?;
    Ok(Json(
        insert_update(&state, &identity, article_id, input, idempotency_key).await?,
    ))
}
pub(super) async fn delete(
    State(state): State<AppState>,
    axum::Extension(identity): axum::Extension<AuthenticatedIdentity>,
    Path((article_id, update_id)): Path<(i64, i64)>,
) -> ApiResult<DeletionReceipt> {
    let transaction = begin_mutation(&state.pool, &identity).await?;
    let deletion = sqlx::query("DELETE FROM wei_yan WHERE id=? AND source=? AND type='news'")
        .bind(update_id)
        .bind(article_id);
    finish_delete(transaction, deletion).await
}

pub(super) async fn edit(
    State(state): State<AppState>,
    axum::Extension(identity): axum::Extension<AuthenticatedIdentity>,
    Path((article_id, update_id)): Path<(i64, i64)>,
    crate::ContractJson(input): crate::ContractJson<ArticleUpdateInput>,
) -> ApiResult<ArticleUpdate> {
    let mut transaction = begin_mutation(&state.pool, &identity).await?;
    sqlx::query_scalar::<_, i64>("SELECT id FROM article WHERE id=? AND deleted=0")
        .bind(article_id)
        .fetch_optional(&mut *transaction)
        .await?
        .ok_or_else(absent)?;
    let create_time = normalize_update_time(input.create_time)?;
    let update = sqlx::query_as(
        "UPDATE wei_yan SET content=?,create_time=COALESCE(?,create_time)
         WHERE id=? AND source=? AND type='news' RETURNING id,content,create_time",
    )
    .bind(input.content.as_str())
    .bind(create_time)
    .bind(update_id)
    .bind(article_id)
    .fetch_optional(&mut *transaction)
    .await?
    .ok_or_else(absent)?;
    transaction.commit().await?;
    Ok(Json(update))
}

fn normalize_update_time(raw: Option<String>) -> Result<Option<String>, AppError> {
    use chrono::{DateTime, Datelike, NaiveDate, NaiveDateTime, Timelike, Utc};

    let Some(raw) = raw else {
        return Ok(None);
    };
    let value = raw.trim();
    if value.is_empty() {
        return Ok(None);
    }
    if raw.len() > 64 {
        return Err(invalid("日期时间无效"));
    }
    let normalized = value
        .split_once(' ')
        .map(|(date, rest)| [date, "T", rest].concat());
    let value = normalized.as_deref().unwrap_or(value);
    // Only absolute calendar input is admitted. SQLite's datetime() also accepts
    // relative values such as "now", which make the same retry hash differently.
    let parsed = DateTime::parse_from_rfc3339(value)
        .ok()
        .map(|value| value.with_timezone(&Utc))
        .or_else(|| {
            ["%Y-%m-%dT%H:%M:%S%.f", "%Y-%m-%dT%H:%M"]
                .into_iter()
                .find_map(|format| NaiveDateTime::parse_from_str(value, format).ok())
                .map(|value| value.and_utc())
        })
        .or_else(|| {
            NaiveDate::parse_from_str(value, "%Y-%m-%d")
                .ok()
                .and_then(|value| value.and_hms_opt(0, 0, 0))
                .map(|value| value.and_utc())
        })
        .filter(|value| (0..=9999).contains(&value.year()) && value.nanosecond() < 1_000_000_000)
        .ok_or_else(|| invalid("日期时间无效"))?;
    Ok(Some(parsed.format("%Y-%m-%d %H:%M:%S").to_string()))
}

async fn article_author_id(
    connection: &mut sqlx::SqliteConnection,
    article_id: i64,
) -> Result<i64, AppError> {
    sqlx::query_scalar("SELECT user_id FROM article WHERE id=? AND deleted=0")
        .bind(article_id)
        .fetch_optional(connection)
        .await?
        .ok_or_else(absent)
}

async fn insert_update(
    state: &AppState,
    identity: &AuthenticatedIdentity,
    article_id: i64,
    input: ArticleUpdateInput,
    idempotency_key: Option<IdempotencyKey<'_>>,
) -> Result<ArticleUpdate, AppError> {
    let content = input.content.as_str();
    let create_time = normalize_update_time(input.create_time)?;
    // Bind the key to its article and normalized original draft, including time.
    let submission =
        idempotency_key.map(|key| key.bind_payload(&(article_id, content, &create_time)));
    let mut transaction = begin_mutation(&state.pool, identity).await?;
    let author_id = article_author_id(&mut transaction, article_id).await?;
    let update = if let Some(submission) = &submission
        && let Some((saved_hash, update_id)) = sqlx::query_as::<_, (Vec<u8>, Option<i64>)>(
            "SELECT request_hash,news_id FROM article_news_submission WHERE request_id=?",
        )
        .bind(submission.key.as_str())
        .fetch_optional(&mut *transaction)
        .await?
    {
        if saved_hash != submission.hash {
            return Err(AppError::Public(
                HttpStatus::Conflict,
                "进展请求标识已用于不同内容",
            ));
        }
        let update_id = update_id.ok_or(AppError::Public(
            HttpStatus::Conflict,
            "原进展已删除，不会重复发表",
        ))?;
        // A replay returns the current row, including edits made after publication.
        sqlx::query_as(
            "SELECT id,content,create_time FROM wei_yan WHERE id=? AND source=? AND type='news'",
        )
        .bind(update_id)
        .bind(article_id)
        .fetch_one(&mut *transaction)
        .await?
    } else {
        let inserted: ArticleUpdate = sqlx::query_as(
            "INSERT INTO wei_yan(user_id,content,type,source,is_public,create_time)
             VALUES(?,?,'news',?,1,COALESCE(?,CURRENT_TIMESTAMP)) RETURNING id,content,create_time",
        )
        .bind(author_id)
        .bind(content)
        .bind(article_id)
        .bind(create_time)
        .fetch_one(&mut *transaction)
        .await?;
        if let Some(submission) = submission {
            sqlx::query("INSERT INTO article_news_submission(request_id,request_hash,news_id) VALUES(?,?,?)")
                .bind(submission.key.as_str())
                .bind(submission.hash.as_slice())
                .bind(inserted.id)
                .execute(&mut *transaction)
                .await?;
        }
        inserted
    };
    transaction.commit().await?;
    Ok(update)
}
