//! Authenticated article edits and their commit receipts.
use super::{ArticleAudience, ArticleDetail, access::hash_article_password, load_article};
use crate::content::{begin_mutation, finish_delete, input::IdempotencyKey};
use crate::{ApiResult, AppError, AppState, DeletionReceipt, absent, invalid};
use axum::{
    Json,
    extract::{Request, State},
    http::HeaderMap,
    middleware::Next,
    response::{IntoResponse, Response},
};
use blog_application::{
    admin_core::AuthenticatedIdentity, error::HttpStatus, server_cli::ContractPath as Path,
};
use serde::{Deserialize, Serialize};
use std::sync::Arc;
use tokio::sync::{Semaphore, TryAcquireError};

pub(super) async fn admin_article(
    State(state): State<AppState>,
    Path(id): Path<i64>,
) -> ApiResult<ArticleDetail> {
    Ok(Json(
        load_article(&state.pool, id, ArticleAudience::Administrator).await?,
    ))
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct ArticleDraft {
    article_title: String,
    article_content: String,
    article_cover: Option<String>,
    video_url: Option<String>,
    sort_id: i64,
    label_id: i64,
    view_status: bool,
    recommend_status: bool,
    comment_status: bool,
    password: Option<String>,
    tips: Option<String>,
}

#[derive(Deserialize)]
#[serde(try_from = "ArticleDraft")]
pub(super) struct ArticleInput(ArticleDraft);

const MAX_CONTENT_BYTES: usize = 2_000_000;
const METADATA_BUDGET_BYTES: usize = 2 * 1024 * 1024;
// A JSON escape can use six wire bytes for one byte of UTF-8 content.
// Retain the previous JSON allowance for the surrounding request fields.
pub(super) const ARTICLE_BODY_LIMIT: usize = 6 * MAX_CONTENT_BYTES + METADATA_BUDGET_BYTES;

pub(super) async fn admit_article_write(
    State(slots): State<Arc<Semaphore>>,
    request: Request,
    next: Next,
) -> Response {
    let _permit = match slots.try_acquire() {
        Ok(permit) => permit,
        Err(TryAcquireError::NoPermits) => {
            return AppError::Public(
                HttpStatus::ServiceUnavailable,
                "文章保存暂时繁忙，请稍后重试",
            )
            .into_response();
        }
        Err(TryAcquireError::Closed) => {
            unreachable!("invariant: article write admission is never closed")
        }
    };
    next.run(request).await
}

#[derive(Debug, thiserror::Error)]
enum ArticleInputError {
    #[error("文章标题无效")]
    Title,
    #[error("文章内容无效")]
    Content,
    #[error("文章附加信息过长")]
    Metadata,
    #[error("请选择分类和标签")]
    Taxonomy,
    #[error("公开文章不可设置访问密码")]
    PublicPassword,
}

impl TryFrom<ArticleDraft> for ArticleInput {
    type Error = ArticleInputError;

    fn try_from(input: ArticleDraft) -> Result<Self, Self::Error> {
        if input.article_title.trim().is_empty() || input.article_title.chars().count() > 120 {
            return Err(ArticleInputError::Title);
        }
        if input.article_content.trim().is_empty()
            || input.article_content.len() > MAX_CONTENT_BYTES
        {
            return Err(ArticleInputError::Content);
        }
        // Keep the decoded row below SQLite's connection limit even when
        // the expanded wire budget is used for fields other than content.
        let metadata_bytes: usize = [&input.article_cover, &input.video_url, &input.tips]
            .into_iter()
            .flatten()
            .map(String::len)
            .sum();
        if metadata_bytes > METADATA_BUDGET_BYTES {
            return Err(ArticleInputError::Metadata);
        }
        if input.sort_id < 1 || input.label_id < 1 {
            return Err(ArticleInputError::Taxonomy);
        }
        if input.view_status && input.password.is_some() {
            return Err(ArticleInputError::PublicPassword);
        }
        Ok(Self(input))
    }
}

const PASSWORD_REQUIRED: &str = "加密文章必须设置访问密码";
const TAXONOMY_MISMATCH: &str = "标签不属于所选分类，请重新选择分类和标签";

macro_rules! article_taxonomy_matches {
    () => {
        "EXISTS(SELECT 1 FROM label l JOIN sort s ON s.id=l.sort_id WHERE l.id=? AND s.id=?)"
    };
}

// Check taxonomy under the writer lock shared with label and category changes.
async fn validate_article_taxonomy(
    transaction: &mut sqlx::Transaction<'_, sqlx::Sqlite>,
    input: &ArticleDraft,
) -> Result<(), AppError> {
    let matches: bool = sqlx::query_scalar(concat!("SELECT ", article_taxonomy_matches!()))
        .bind(input.label_id)
        .bind(input.sort_id)
        .fetch_one(&mut **transaction)
        .await?;
    if !matches {
        return Err(invalid(TAXONOMY_MISMATCH));
    }
    Ok(())
}

pub(super) async fn create_article(
    State(state): State<AppState>,
    axum::Extension(identity): axum::Extension<AuthenticatedIdentity>,
    headers: HeaderMap,
    crate::ContractJson(ArticleInput(input)): crate::ContractJson<ArticleInput>,
) -> ApiResult<ArticleDetail> {
    if !input.view_status && input.password.is_none() {
        return Err(invalid(PASSWORD_REQUIRED));
    }
    let request = IdempotencyKey::from_headers(&headers)?.map(|key| key.bind_payload(&input));
    let password = hash_article_password(&state.password_slots, input.password.as_deref()).await?;
    let mut transaction = begin_mutation(&state.pool, &identity).await?;
    if let Some(request) = &request
        && let Some((hash, id, deleted)) = sqlx::query_as::<_, (Vec<u8>, i64, i64)>(
            "SELECT s.request_hash,s.article_id,a.deleted FROM article_submission s
             JOIN article a ON a.id=s.article_id WHERE s.request_id=?",
        )
        .bind(request.key.as_str())
        .fetch_optional(&mut *transaction)
        .await?
    {
        if hash != request.hash || deleted != 0 {
            return Err(AppError::Public(
                HttpStatus::Conflict,
                "文章请求已使用或文章已删除",
            ));
        }
        let article = load_article(&mut *transaction, id, ArticleAudience::Administrator).await?;
        transaction.commit().await?;
        return Ok(Json(article));
    }
    let author = crate::site_author_id(&mut *transaction).await?;
    validate_article_taxonomy(&mut transaction, &input).await?;
    let id = sqlx::query("INSERT INTO article(user_id,sort_id,label_id,article_cover,article_title,article_content,video_url,view_status,recommend_status,comment_status,password,tips) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)")
        .bind(author)
        .bind(input.sort_id).bind(input.label_id).bind(input.article_cover).bind(input.article_title).bind(input.article_content).bind(input.video_url)
        .bind(i64::from(input.view_status)).bind(i64::from(input.recommend_status)).bind(i64::from(input.comment_status)).bind(password).bind(input.tips)
        .execute(&mut *transaction).await?.last_insert_rowid();
    if let Some(request) = request {
        sqlx::query(
            "INSERT INTO article_submission(request_id,request_hash,article_id) VALUES(?,?,?)",
        )
        .bind(request.key.as_str())
        .bind(request.hash.as_slice())
        .bind(id)
        .execute(&mut *transaction)
        .await?;
    }
    let article = load_article(&mut *transaction, id, ArticleAudience::Administrator).await?;
    transaction.commit().await?;
    Ok(Json(article))
}

pub(super) async fn update_article(
    State(state): State<AppState>,
    axum::Extension(identity): axum::Extension<AuthenticatedIdentity>,
    Path(id): Path<i64>,
    crate::ContractJson(ArticleInput(input)): crate::ContractJson<ArticleInput>,
) -> ApiResult<ArticleDetail> {
    let password = hash_article_password(&state.password_slots, input.password.as_deref()).await?;
    let mut transaction = begin_mutation(&state.pool, &identity).await?;
    // A missing password takes precedence over checking taxonomy.
    let (taxonomy_matches, reindex): (Option<bool>, bool) = sqlx::query_as(concat!(
        "SELECT CASE WHEN ? AND password IS NULL THEN NULL ELSE ",
        article_taxonomy_matches!(),
        " END, CASE WHEN article_title=? THEN article_content<>? ELSE 1 END
         FROM article WHERE id=? AND deleted=0"
    ))
    .bind(!input.view_status && input.password.is_none())
    .bind(input.label_id)
    .bind(input.sort_id)
    .bind(&input.article_title)
    .bind(&input.article_content)
    .bind(id)
    .fetch_optional(&mut *transaction)
    .await?
    .ok_or_else(absent)?;
    match taxonomy_matches {
        Some(true) => {}
        Some(false) => return Err(invalid(TAXONOMY_MISMATCH)),
        None => return Err(invalid(PASSWORD_REQUIRED)),
    }

    let mut update = sqlx::QueryBuilder::<sqlx::Sqlite>::new("UPDATE article SET sort_id=");
    update
        .push_bind(input.sort_id)
        .push(",label_id=")
        .push_bind(input.label_id)
        .push(",article_cover=")
        .push_bind(input.article_cover)
        .push(",video_url=")
        .push_bind(input.video_url)
        .push(",view_status=")
        .push_bind(input.view_status)
        .push(",recommend_status=")
        .push_bind(input.recommend_status)
        .push(",comment_status=")
        .push_bind(input.comment_status)
        .push(",password=CASE WHEN ")
        .push_bind(input.view_status)
        .push(" THEN NULL ELSE COALESCE(")
        .push_bind(password)
        .push(",password) END,tips=")
        .push_bind(input.tips)
        .push(",update_time=CURRENT_TIMESTAMP");
    // SQLite fires UPDATE OF triggers for columns named in SET.
    if reindex {
        update
            .push(",article_title=")
            .push_bind(input.article_title)
            .push(",article_content=")
            .push_bind(input.article_content);
    }
    update
        .push(" WHERE id=")
        .push_bind(id)
        .push(" AND deleted=0")
        .build()
        .execute(&mut *transaction)
        .await?;
    let article = load_article(&mut *transaction, id, ArticleAudience::Administrator).await?;
    transaction.commit().await?;
    Ok(Json(article))
}

pub(super) async fn delete_article(
    State(state): State<AppState>,
    axum::Extension(identity): axum::Extension<AuthenticatedIdentity>,
    Path(id): Path<i64>,
) -> ApiResult<DeletionReceipt> {
    let transaction = begin_mutation(&state.pool, &identity).await?;
    let deletion = sqlx::query(
        "UPDATE article SET deleted=1,update_time=CURRENT_TIMESTAMP WHERE id=? AND deleted=0",
    )
    .bind(id);
    finish_delete(transaction, deletion).await
}
