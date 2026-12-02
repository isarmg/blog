use crate::{ApiResult, AppError, AppState, DeletionReceipt, absent, invalid};
use axum::{
    Json, Router,
    extract::State,
    routing::{get, post, put},
};
use blog_application::admin_core::AuthenticatedIdentity;
use blog_application::error::HttpStatus;
use blog_application::server_cli::{ContractPath as Path, ContractQuery as Query};
use serde::{Deserialize, Serialize};

pub(super) fn public_routes() -> Router<AppState> {
    Router::new()
        .route("/api/v1/categories", get(categories))
        .route("/api/v1/site/stats", get(public_site_stats))
        .route("/api/v1/labels", get(public_labels))
}

pub(super) fn admin_routes() -> Router<AppState> {
    Router::new()
        .route("/api/v1/content/categories", post(create_category))
        .route(
            "/api/v1/content/categories/{id}",
            put(update_category).delete(delete_category),
        )
        .route(
            "/api/v1/content/labels",
            get(admin_labels).post(create_label),
        )
        .route(
            "/api/v1/content/labels/{id}",
            put(update_label).delete(delete_label),
        )
}

fn taxonomy_name(raw: &str, limit: usize) -> Option<&str> {
    if raw.chars().nth(limit).is_some() {
        return None;
    }
    let name = raw.trim();
    (!name.is_empty()).then_some(name)
}

macro_rules! article_counts_by {
    ($column:literal) => {
        concat!(
            "SELECT ",
            $column,
            " AS taxonomy_id,COUNT(*) AS article_count
             FROM article NOT INDEXED WHERE ",
            listed_articles!(),
            " GROUP BY ",
            $column
        )
    };
}

#[derive(Serialize, sqlx::FromRow)]
struct Category {
    id: i64,
    sort_name: String,
    sort_description: Option<String>,
    priority: Option<i64>,
    article_count: i64,
}
#[derive(Serialize, sqlx::FromRow)]
struct PublicSiteStats {
    article_count: i64,
    view_count: i64,
}
async fn public_site_stats(State(state): State<AppState>) -> ApiResult<PublicSiteStats> {
    // Computing all displayed totals in rowid order avoids date-index lookups.
    Ok(Json(
        sqlx::query_as(concat!(
            "SELECT COUNT(*) AS article_count,COALESCE(SUM(view_count),0) AS view_count
             FROM article NOT INDEXED WHERE ",
            listed_articles!()
        ))
        .fetch_one(&state.pool)
        .await?,
    ))
}
async fn categories(State(state): State<AppState>) -> ApiResult<Vec<Category>> {
    Ok(Json(
        sqlx::query_as(concat!(
            "SELECT s.id,s.sort_name,s.sort_description,s.priority,COALESCE(counts.article_count,0) AS article_count
             FROM sort s LEFT JOIN (",
            article_counts_by!("sort_id"),
            ") counts ON counts.taxonomy_id=s.id ORDER BY s.priority DESC,s.id"
        ))
        .fetch_all(&state.pool)
        .await?,
    ))
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct LabelQuery {
    sort_id: Option<i64>,
}
#[derive(Serialize, sqlx::FromRow)]
struct PublicLabel {
    id: i64,
    sort_id: i64,
    label_name: String,
    label_description: Option<String>,
    article_count: i64,
}
async fn public_labels(
    State(state): State<AppState>,
    Query(query): Query<LabelQuery>,
) -> ApiResult<Vec<PublicLabel>> {
    let labels = match query.sort_id {
        Some(sort_id) => sqlx::query_as(concat!(
            "SELECT l.id,l.sort_id,l.label_name,l.label_description,
                    (SELECT COUNT(*) FROM article WHERE label_id=l.id AND ",
            listed_articles!(),
            ") AS article_count FROM label l WHERE l.sort_id=? ORDER BY l.id"
        ))
        .bind(sort_id),
        None => sqlx::query_as(concat!(
            "SELECT l.id,l.sort_id,l.label_name,l.label_description,COALESCE(counts.article_count,0) AS article_count
             FROM label l LEFT JOIN (",
            article_counts_by!("label_id"),
            ") counts ON counts.taxonomy_id=l.id ORDER BY l.id"
        )),
    };
    Ok(Json(labels.fetch_all(&state.pool).await?))
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct CategoryInput {
    name: String,
    description: Option<String>,
    priority: Option<i64>,
}
async fn create_category(
    State(state): State<AppState>,
    axum::Extension(identity): axum::Extension<AuthenticatedIdentity>,
    crate::ContractJson(input): crate::ContractJson<CategoryInput>,
) -> ApiResult<Category> {
    let name = taxonomy_name(&input.name, 64).ok_or_else(|| invalid("分类名称无效"))?;
    let mut transaction = crate::content::begin_mutation(&state.pool, &identity).await?;
    let category = sqlx::query_as(
        "INSERT INTO sort(sort_name,sort_description,priority) VALUES(?,?,?)
         RETURNING id,sort_name,sort_description,priority,0 AS article_count",
    )
    .bind(name)
    .bind(input.description)
    .bind(input.priority.unwrap_or(0))
    .fetch_one(&mut *transaction)
    .await?;
    transaction.commit().await?;
    Ok(Json(category))
}
async fn update_category(
    State(state): State<AppState>,
    axum::Extension(identity): axum::Extension<AuthenticatedIdentity>,
    Path(id): Path<i64>,
    crate::ContractJson(input): crate::ContractJson<CategoryInput>,
) -> ApiResult<Category> {
    let name = taxonomy_name(&input.name, 64).ok_or_else(|| invalid("分类名称无效"))?;
    let mut transaction = crate::content::begin_mutation(&state.pool, &identity).await?;
    let category = sqlx::query_as(concat!(
        "UPDATE sort SET sort_name=?,sort_description=?,priority=? WHERE id=?
         RETURNING id,sort_name,sort_description,priority,
         (SELECT COUNT(*) FROM article WHERE sort_id=sort.id AND ",
        listed_articles!(),
        ") AS article_count"
    ))
    .bind(name)
    .bind(input.description)
    .bind(input.priority.unwrap_or(0))
    .bind(id)
    .fetch_optional(&mut *transaction)
    .await?
    .ok_or_else(absent)?;
    transaction.commit().await?;
    Ok(Json(category))
}
async fn delete_category(
    State(state): State<AppState>,
    axum::Extension(identity): axum::Extension<AuthenticatedIdentity>,
    Path(id): Path<i64>,
) -> ApiResult<DeletionReceipt> {
    let mut transaction = crate::content::begin_mutation(&state.pool, &identity).await?;
    let blocker: i64 = sqlx::query_scalar(
        "SELECT CASE
            WHEN EXISTS(SELECT 1 FROM article WHERE sort_id=?1 AND deleted=0) THEN 1
            WHEN EXISTS(SELECT 1 FROM home_sections WHERE sort_id=?1 AND enabled=1)
                 AND NOT EXISTS(SELECT 1 FROM home_sections WHERE enabled=1 AND (sort_id IS NULL OR sort_id<>?1)) THEN 2
            ELSE 0
         END",
    )
    .bind(id)
    .fetch_one(&mut *transaction)
    .await?;
    match blocker {
        0 => {}
        1 => return Err(AppError::Public(HttpStatus::Conflict, "分类中还有文章")),
        2 => {
            return Err(AppError::Public(
                HttpStatus::Conflict,
                "请先启用其他首页栏目，再删除此分类",
            ));
        }
        _ => unreachable!("invariant: category deletion guard returns 0, 1, or 2"),
    }
    let result = sqlx::query("DELETE FROM sort WHERE id=?")
        .bind(id)
        .execute(&mut *transaction)
        .await?;
    if result.rows_affected() == 0 {
        return Err(absent());
    }
    // Labels have no foreign-key cascade in the current database contract.
    // Remove them in the same transaction so deleted category IDs can be reused safely.
    sqlx::query("DELETE FROM label WHERE sort_id=?")
        .bind(id)
        .execute(&mut *transaction)
        .await?;
    transaction.commit().await?;
    Ok(Json(DeletionReceipt::CONFIRMED))
}

#[derive(Serialize, sqlx::FromRow)]
struct AdminLabel {
    id: i64,
    sort_id: i64,
    label_name: String,
    label_description: Option<String>,
}
async fn admin_labels(State(state): State<AppState>) -> ApiResult<Vec<AdminLabel>> {
    Ok(Json(
        sqlx::query_as::<_, AdminLabel>(
            "SELECT id,sort_id,label_name,label_description FROM label ORDER BY sort_id,id",
        )
        .fetch_all(&state.pool)
        .await?,
    ))
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct LabelInput {
    sort_id: i64,
    name: String,
    description: Option<String>,
}
async fn create_label(
    State(state): State<AppState>,
    axum::Extension(identity): axum::Extension<AuthenticatedIdentity>,
    crate::ContractJson(input): crate::ContractJson<LabelInput>,
) -> ApiResult<AdminLabel> {
    let name = taxonomy_name(&input.name, 32).ok_or_else(|| invalid("标签名称无效"))?;
    let mut transaction = crate::content::begin_mutation(&state.pool, &identity).await?;
    let label = sqlx::query_as(
        "INSERT INTO label(sort_id,label_name,label_description)
         SELECT ?1,?2,?3 WHERE EXISTS(SELECT 1 FROM sort WHERE id=?1)
         RETURNING id,sort_id,label_name,label_description",
    )
    .bind(input.sort_id)
    .bind(name)
    .bind(input.description)
    .fetch_optional(&mut *transaction)
    .await?
    .ok_or_else(|| invalid("分类不存在"))?;
    transaction.commit().await?;
    Ok(Json(label))
}
async fn update_label(
    State(state): State<AppState>,
    axum::Extension(identity): axum::Extension<AuthenticatedIdentity>,
    Path(id): Path<i64>,
    crate::ContractJson(input): crate::ContractJson<LabelInput>,
) -> ApiResult<AdminLabel> {
    let name = taxonomy_name(&input.name, 32).ok_or_else(|| invalid("标签名称无效"))?;
    let mut transaction = crate::content::begin_mutation(&state.pool, &identity).await?;
    let move_blocked: bool = sqlx::query_scalar(
        "SELECT CASE WHEN sort_id=?2 THEN 0
         ELSE EXISTS(SELECT 1 FROM article WHERE label_id=?1 AND deleted=0) END
         FROM label WHERE id=?1",
    )
    .bind(id)
    .bind(input.sort_id)
    .fetch_optional(&mut *transaction)
    .await?
    .ok_or_else(absent)?;
    if move_blocked {
        return Err(AppError::Public(
            HttpStatus::Conflict,
            "标签仍被文章使用，不能更改分类；请先修改文章的分类和标签",
        ));
    }
    let label = sqlx::query_as(
        "UPDATE label SET sort_id=?1,label_name=?2,label_description=?3 WHERE id=?4
         AND EXISTS(SELECT 1 FROM sort WHERE id=?1)
         RETURNING id,sort_id,label_name,label_description",
    )
    .bind(input.sort_id)
    .bind(name)
    .bind(input.description)
    .bind(id)
    .fetch_optional(&mut *transaction)
    .await?
    .ok_or_else(|| invalid("分类不存在"))?;
    transaction.commit().await?;
    Ok(Json(label))
}
async fn delete_label(
    State(state): State<AppState>,
    axum::Extension(identity): axum::Extension<AuthenticatedIdentity>,
    Path(id): Path<i64>,
) -> ApiResult<DeletionReceipt> {
    let mut transaction = crate::content::begin_mutation(&state.pool, &identity).await?;
    let used: bool =
        sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM article WHERE label_id=? AND deleted=0)")
            .bind(id)
            .fetch_one(&mut *transaction)
            .await?;
    if used {
        return Err(AppError::Public(HttpStatus::Conflict, "标签中还有文章"));
    }
    let deletion = sqlx::query("DELETE FROM label WHERE id=?").bind(id);
    super::finish_delete(transaction, deletion).await
}
