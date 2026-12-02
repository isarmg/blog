//! Public and authenticated article routes and their shared stored projection.
mod access;
mod browse;
mod manage;
mod updates;

use crate::{AppError, AppState, absent};
use axum::{
    Router,
    extract::DefaultBodyLimit,
    middleware::from_fn_with_state,
    routing::{get, post, put},
};
use serde::Serialize;
use std::sync::Arc;
use tokio::sync::Semaphore;

pub(super) fn public_routes() -> Router<AppState> {
    Router::new()
        .route("/api/v1/articles", get(browse::public_articles))
        .route("/api/v1/articles/{id}", get(access::public_article))
        .route("/api/v1/articles/{id}/access", get(access::article_access))
        .route("/api/v1/articles/{id}/unlock", post(access::unlock_article))
        .route("/api/v1/articles/{id}/news", get(updates::list_public))
}

pub(super) fn admin_routes() -> Router<AppState> {
    let article_write_layer = (
        from_fn_with_state(Arc::new(Semaphore::new(4)), manage::admit_article_write),
        DefaultBodyLimit::max(manage::ARTICLE_BODY_LIMIT),
    );
    Router::new()
        .route(
            "/api/v1/content/articles",
            get(browse::admin_articles)
                .merge(post(manage::create_article).layer(article_write_layer.clone())),
        )
        .route(
            "/api/v1/content/articles/{id}",
            get(manage::admin_article)
                .merge(put(manage::update_article).layer(article_write_layer))
                .delete(manage::delete_article),
        )
        .route(
            "/api/v1/content/articles/{id}/news",
            get(updates::list_admin).post(updates::create),
        )
        .route(
            "/api/v1/content/articles/{id}/news/{news_id}",
            axum::routing::put(updates::edit).delete(updates::delete),
        )
}

#[derive(Clone, Copy, Debug)]
enum ArticleAudience {
    Public,
    Administrator,
}

#[derive(Serialize, sqlx::FromRow)]
struct ArticlePresentation {
    id: i64,
    article_title: String,
    article_cover: Option<String>,
    sort_id: i64,
    label_id: i64,
    sort_name: Option<String>,
    label_name: Option<String>,
    view_count: i64,
    like_count: i64,
    comment_count: i64,
    recommend_status: i64,
    view_status: i64,
    create_time: Option<String>,
}

#[derive(Serialize, sqlx::FromRow)]
struct ArticleDetail {
    #[sqlx(flatten)]
    #[serde(flatten)]
    presentation: ArticlePresentation,
    user_id: i64,
    article_content: String,
    video_url: Option<String>,
    username: Option<String>,
    comment_status: i64,
    password_required: i64,
    tips: Option<String>,
    update_time: Option<String>,
}

macro_rules! article_presentation_columns {
    () => {
        "id,article_title,article_cover,sort_id,label_id,
    (SELECT sort_name FROM sort WHERE sort.id=article.sort_id) AS sort_name,
    (SELECT label_name FROM label WHERE label.id=article.label_id) AS label_name,
    view_count,like_count,
    (SELECT COUNT(*) FROM comment WHERE source=article.id AND type='article') AS comment_count,
    recommend_status,view_status,create_time"
    };
}

const ARTICLE_PRESENTATION_COLUMNS: &str = article_presentation_columns!();

macro_rules! article_detail_query {
    ($prefix:literal, $suffix:literal) => {
        concat!(
            $prefix,
            article_presentation_columns!(),
            ",user_id,article_content,video_url,
    (SELECT username FROM user WHERE user.id=article.user_id) AS username,
    comment_status,CASE WHEN password IS NULL THEN 0 ELSE 1 END AS password_required,
    tips,update_time",
            $suffix
        )
    };
}

async fn load_article<'executor, E>(
    executor: E,
    id: i64,
    audience: ArticleAudience,
) -> Result<ArticleDetail, AppError>
where
    E: sqlx::Executor<'executor, Database = sqlx::Sqlite>,
{
    let sql = match audience {
        ArticleAudience::Administrator => {
            article_detail_query!("SELECT ", " FROM article WHERE id=? AND deleted=0")
        }
        ArticleAudience::Public => article_detail_query!(
            "SELECT ",
            " FROM article WHERE id=? AND deleted=0 AND view_status=1 AND password IS NULL"
        ),
    };
    sqlx::query_as::<_, ArticleDetail>(sql)
        .bind(id)
        .fetch_optional(executor)
        .await?
        .ok_or_else(absent)
}

async fn record_article_view(
    pool: &sqlx::SqlitePool,
    id: i64,
    verified_password_hash: Option<&str>,
) -> Result<Option<ArticleDetail>, AppError> {
    // Check access as part of the write, including after password verification waits.
    let mut rows = sqlx::query_as(article_detail_query!(
        "UPDATE article SET view_count=view_count+1
         WHERE id=?1 AND deleted=0 AND password IS ?2 AND (?2 IS NOT NULL OR view_status=1)
         RETURNING ",
        ""
    ))
    .bind(id)
    .bind(verified_password_hash)
    // Consume the statement to completion so an implicit commit error reaches the caller.
    .fetch_all(pool)
    .await?;
    Ok(rows.pop())
}

pub(super) async fn require_public_article(
    connection: &mut sqlx::SqliteConnection,
    id: i64,
) -> Result<(), AppError> {
    sqlx::query_scalar::<_, i64>(
        "SELECT id FROM article WHERE id=? AND deleted=0 AND view_status=1 AND password IS NULL",
    )
    .bind(id)
    .fetch_optional(connection)
    .await?
    .ok_or_else(absent)?;
    Ok(())
}
