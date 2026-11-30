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
pub(super) struct ArticleNews {
    id: i64,
    content: String,
    create_time: Option<String>,
}

pub(super) async fn article_news(
    State(state): State<AppState>,
    Path(id): Path<i64>,
) -> ApiResult<Vec<ArticleNews>> {
    let mut transaction = state.pool.begin().await?;
    require_public_article(&mut transaction, id).await?;
    let rows = sqlx::query_as(
        "SELECT id,content,create_time FROM wei_yan WHERE type='news' AND source=? AND is_public=1
         ORDER BY create_time DESC,id DESC LIMIT 100",
    )
    .bind(id)
    .fetch_all(&mut *transaction)
    .await?;
    transaction.commit().await?;
    Ok(Json(rows))
}
pub(super) async fn admin_article_news(
    State(state): State<AppState>,
    Path(id): Path<i64>,
    Query(query): Query<PageQuery>,
) -> ApiResult<PageResult<ArticleNews>> {
    let pagination = query.admin_bounds();
    let transaction = state.pool.begin().await?;
    let count = sqlx::query_scalar(
        "SELECT (SELECT COUNT(*) FROM wei_yan WHERE type='news' AND source=article.id)
         FROM article WHERE id=? AND deleted=0",
    )
    .bind(id);
    let rows = sqlx::query_as(
        "SELECT id,content,create_time FROM wei_yan WHERE type='news' AND source=?
         ORDER BY create_time DESC,id DESC LIMIT ? OFFSET ?",
    )
    .bind(id);
    pagination.fetch(transaction, count, rows).await.map(Json)
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct ArticleNewsInput {
    content: ShortContent,
    create_time: Option<String>,
}
pub(super) async fn admin_create_article_news(
    State(state): State<AppState>,
    axum::Extension(identity): axum::Extension<AuthenticatedIdentity>,
    Path(id): Path<i64>,
    headers: HeaderMap,
    crate::ContractJson(input): crate::ContractJson<ArticleNewsInput>,
) -> ApiResult<ArticleNews> {
    let request_id = IdempotencyKey::from_headers(&headers)?;
    Ok(Json(
        insert_article_news(&state, &identity, id, input, request_id).await?,
    ))
}
pub(super) async fn admin_delete_article_news(
    State(state): State<AppState>,
    axum::Extension(identity): axum::Extension<AuthenticatedIdentity>,
    Path((article_id, news_id)): Path<(i64, i64)>,
) -> ApiResult<DeletionReceipt> {
    let transaction = begin_mutation(&state.pool, &identity).await?;
    let deletion = sqlx::query("DELETE FROM wei_yan WHERE id=? AND source=? AND type='news'")
        .bind(news_id)
        .bind(article_id);
    finish_delete(transaction, deletion).await
}

pub(super) async fn admin_update_article_news(
    State(state): State<AppState>,
    axum::Extension(identity): axum::Extension<AuthenticatedIdentity>,
    Path((article_id, news_id)): Path<(i64, i64)>,
    crate::ContractJson(input): crate::ContractJson<ArticleNewsInput>,
) -> ApiResult<ArticleNews> {
    let mut transaction = begin_mutation(&state.pool, &identity).await?;
    sqlx::query_scalar::<_, i64>("SELECT id FROM article WHERE id=? AND deleted=0")
        .bind(article_id)
        .fetch_optional(&mut *transaction)
        .await?
        .ok_or_else(absent)?;
    let time = normalize_news_time(input.create_time)?;
    let result = sqlx::query_as(
        "UPDATE wei_yan SET content=?,create_time=COALESCE(?,create_time)
         WHERE id=? AND source=? AND type='news' RETURNING id,content,create_time",
    )
    .bind(input.content.as_str())
    .bind(time)
    .bind(news_id)
    .bind(article_id)
    .fetch_optional(&mut *transaction)
    .await?
    .ok_or_else(absent)?;
    transaction.commit().await?;
    Ok(Json(result))
}

fn normalize_news_time(raw: Option<String>) -> Result<Option<String>, AppError> {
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

async fn article_author(connection: &mut sqlx::SqliteConnection, id: i64) -> Result<i64, AppError> {
    sqlx::query_scalar("SELECT user_id FROM article WHERE id=? AND deleted=0")
        .bind(id)
        .fetch_optional(connection)
        .await?
        .ok_or_else(absent)
}

async fn insert_article_news(
    state: &AppState,
    identity: &AuthenticatedIdentity,
    id: i64,
    input: ArticleNewsInput,
    request_id: Option<IdempotencyKey<'_>>,
) -> Result<ArticleNews, AppError> {
    let content = input.content.as_str();
    let time = normalize_news_time(input.create_time)?;
    // Bind the key to its article and normalized original draft, including time.
    let request = request_id.map(|key| key.bind_payload(&(id, content, &time)));
    let mut transaction = begin_mutation(&state.pool, identity).await?;
    let author = article_author(&mut transaction, id).await?;
    let result = if let Some(request) = &request
        && let Some((hash, news_id)) = sqlx::query_as::<_, (Vec<u8>, Option<i64>)>(
            "SELECT request_hash,news_id FROM article_news_submission WHERE request_id=?",
        )
        .bind(request.key.as_str())
        .fetch_optional(&mut *transaction)
        .await?
    {
        if hash != request.hash {
            return Err(AppError::Public(
                HttpStatus::Conflict,
                "进展请求标识已用于不同内容",
            ));
        }
        let news_id = news_id.ok_or(AppError::Public(
            HttpStatus::Conflict,
            "原进展已删除，不会重复发表",
        ))?;
        // A replay returns the current row, including edits made after publication.
        sqlx::query_as(
            "SELECT id,content,create_time FROM wei_yan WHERE id=? AND source=? AND type='news'",
        )
        .bind(news_id)
        .bind(id)
        .fetch_one(&mut *transaction)
        .await?
    } else {
        let news: ArticleNews = sqlx::query_as(
            "INSERT INTO wei_yan(user_id,content,type,source,is_public,create_time)
             VALUES(?,?,'news',?,1,COALESCE(?,CURRENT_TIMESTAMP)) RETURNING id,content,create_time",
        )
        .bind(author)
        .bind(content)
        .bind(id)
        .bind(time)
        .fetch_one(&mut *transaction)
        .await?;
        if let Some(request) = request {
            sqlx::query("INSERT INTO article_news_submission(request_id,request_hash,news_id) VALUES(?,?,?)")
                .bind(request.key.as_str())
                .bind(request.hash.as_slice())
                .bind(news.id)
                .execute(&mut *transaction)
                .await?;
        }
        news
    };
    transaction.commit().await?;
    Ok(result)
}
