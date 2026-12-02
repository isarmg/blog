use super::{PageQuery, PageResult};
use crate::{ApiResult, AppError, AppState, DeletionReceipt, absent, invalid};
use axum::{
    Json, Router,
    extract::State,
    routing::{get, put},
};
use blog_application::admin_core::AuthenticatedIdentity;
use blog_application::server_cli::{ContractPath as Path, ContractQuery as Query};
use serde::{Deserialize, Serialize};

pub(super) fn public_routes() -> Router<AppState> {
    Router::new()
        .route("/api/v1/links/page", get(link_page))
        .route("/api/v1/links/classes", get(link_classes))
}

pub(super) fn admin_routes() -> Router<AppState> {
    Router::new()
        .route(
            "/api/v1/content/links",
            get(content_links).post(create_link),
        )
        .route(
            "/api/v1/content/links/{id}",
            put(update_link).delete(delete_link),
        )
        .route("/api/v1/content/links/{id}/status", put(change_link_status))
}

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "camelCase")]
enum LinkKind {
    Favorites,
    FriendUrl,
    LovePhoto,
    Funny,
}

impl LinkKind {
    fn as_str(self) -> &'static str {
        match self {
            Self::Favorites => "favorites",
            Self::FriendUrl => "friendUrl",
            Self::LovePhoto => "lovePhoto",
            Self::Funny => "funny",
        }
    }
}

#[derive(Serialize, sqlx::FromRow)]
struct PublicLink {
    id: i64,
    title: Option<String>,
    classify: Option<String>,
    cover: Option<String>,
    url: Option<String>,
    introduction: Option<String>,
    link_type: Option<String>,
    create_time: Option<String>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct LinkQuery {
    kind: Option<LinkKind>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct LinkPageQuery {
    kind: LinkKind,
    classify: Option<String>,
    page: Option<i64>,
    size: Option<i64>,
}

fn classify_too_long(value: &str) -> bool {
    const MAX_CHARACTERS: usize = 32;
    value.chars().nth(MAX_CHARACTERS).is_some()
}

async fn link_page(
    State(state): State<AppState>,
    Query(query): Query<LinkPageQuery>,
) -> ApiResult<PageResult<PublicLink>> {
    // Preserve existing short filters and accept every classification allowed on write.
    if query
        .classify
        .as_deref()
        .is_some_and(|value| value.len() > 100 && classify_too_long(value))
    {
        return Err(invalid("资源筛选无效"));
    }
    let pagination = PageQuery {
        page: query.page,
        size: query.size,
    }
    .bounds(12, 100);
    let transaction = state.pool.begin().await?;
    let count = sqlx::query_scalar("SELECT COUNT(*) FROM resource_path WHERE type=?1 AND status=1 AND (?2 IS NULL OR classify=?2)")
        .bind(query.kind.as_str())
        .bind(&query.classify);
    let rows = sqlx::query_as("SELECT id,title,classify,cover,url,introduction,type AS link_type,create_time FROM resource_path WHERE type=?1 AND status=1 AND (?2 IS NULL OR classify=?2) ORDER BY id DESC LIMIT ?3 OFFSET ?4")
        .bind(query.kind.as_str())
        .bind(&query.classify);
    pagination.fetch(transaction, count, rows).await.map(Json)
}
#[derive(Serialize, sqlx::FromRow)]
struct LinkClass {
    classify: String,
    count: i64,
}
async fn link_classes(
    State(state): State<AppState>,
    Query(query): Query<LinkQuery>,
) -> ApiResult<Vec<LinkClass>> {
    let kind = query.kind.unwrap_or(LinkKind::LovePhoto);
    Ok(Json(sqlx::query_as::<_,LinkClass>("SELECT classify,COUNT(*) AS count FROM resource_path WHERE type=? AND status=1 AND classify<>'' GROUP BY classify ORDER BY MAX(id) DESC")
        .bind(kind.as_str()).fetch_all(&state.pool).await?))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct LinkStatusInput {
    active: bool,
}
#[derive(Serialize, sqlx::FromRow)]
struct AdminLink {
    #[sqlx(flatten)]
    #[serde(flatten)]
    link: PublicLink,
    status: Option<i64>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct AdminLinkQuery {
    kind: Option<LinkKind>,
    status: Option<i64>,
    page: Option<i64>,
    size: Option<i64>,
}
async fn content_links(
    State(state): State<AppState>,
    Query(query): Query<AdminLinkQuery>,
) -> ApiResult<PageResult<AdminLink>> {
    let pagination = PageQuery {
        page: query.page,
        size: query.size,
    }
    .admin_bounds();
    let kind = query.kind.map(LinkKind::as_str);
    if query.status.is_some_and(|status| !matches!(status, 0 | 1)) {
        return Err(invalid("资源状态无效"));
    }
    let transaction = state.pool.begin().await?;
    let count = sqlx::query_scalar(
        "SELECT COUNT(*) FROM resource_path WHERE (?1 IS NULL OR type=?1) AND (?2 IS NULL OR status=?2)",
    )
    .bind(kind)
    .bind(query.status);
    let rows = sqlx::query_as("SELECT id,title,classify,cover,url,introduction,type AS link_type,status,create_time FROM resource_path WHERE (?1 IS NULL OR type=?1) AND (?2 IS NULL OR status=?2) ORDER BY id DESC LIMIT ?3 OFFSET ?4")
        .bind(kind)
        .bind(query.status);
    pagination.fetch(transaction, count, rows).await.map(Json)
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct LinkInput {
    title: String,
    classify: Option<String>,
    cover: Option<String>,
    url: Option<String>,
    introduction: Option<String>,
    link_type: LinkKind,
    status: bool,
}

type LinkWrite =
    sqlx::query::QueryAs<'static, sqlx::Sqlite, AdminLink, sqlx::sqlite::SqliteArguments>;

impl LinkInput {
    fn write_query(self, sql: &'static str) -> LinkWrite {
        sqlx::query_as(sql)
            .bind(self.title)
            .bind(self.classify)
            .bind(self.cover)
            .bind(self.url)
            .bind(self.introduction)
            .bind(self.link_type.as_str())
            .bind(i64::from(self.status))
    }
}

fn valid_target_url(value: &str) -> bool {
    value.len() <= 2048
        && value.split_once("://").is_some_and(|(scheme, _)| {
            scheme.eq_ignore_ascii_case("http") || scheme.eq_ignore_ascii_case("https")
        })
        && url::Url::parse(value).is_ok_and(|url| url.has_host())
}

fn validate_link(input: &LinkInput) -> Result<(), AppError> {
    if input.title.trim().is_empty()
        || input.title.chars().count() > 64
        || input.classify.as_deref().is_some_and(classify_too_long)
        || input
            .introduction
            .as_deref()
            .is_some_and(|v| v.chars().count() > 1024)
        || input.cover.as_deref().is_some_and(|v| {
            v.len() > 2048
                || !(v.starts_with("https://") || v.starts_with("http://") || v.starts_with('/'))
        })
        || input
            .url
            .as_deref()
            .is_some_and(|value| !valid_target_url(value))
    {
        return Err(invalid("资源内容无效"));
    }
    Ok(())
}
async fn create_link(
    State(state): State<AppState>,
    axum::Extension(identity): axum::Extension<AuthenticatedIdentity>,
    crate::ContractJson(input): crate::ContractJson<LinkInput>,
) -> ApiResult<AdminLink> {
    validate_link(&input)?;
    let mut transaction = crate::content::begin_mutation(&state.pool, &identity).await?;
    let link = input.write_query(
        "INSERT INTO resource_path(title,classify,cover,url,introduction,type,status) VALUES(?,?,?,?,?,?,?)
         RETURNING id,title,classify,cover,url,introduction,type AS link_type,status,create_time",
    )
    .fetch_one(&mut *transaction)
    .await?;
    transaction.commit().await?;
    Ok(Json(link))
}
async fn update_link(
    State(state): State<AppState>,
    axum::Extension(identity): axum::Extension<AuthenticatedIdentity>,
    Path(id): Path<i64>,
    crate::ContractJson(input): crate::ContractJson<LinkInput>,
) -> ApiResult<AdminLink> {
    validate_link(&input)?;
    let mut transaction = crate::content::begin_mutation(&state.pool, &identity).await?;
    let link = input.write_query(
        "UPDATE resource_path SET title=?,classify=?,cover=?,url=?,introduction=?,type=?,status=? WHERE id=?
         RETURNING id,title,classify,cover,url,introduction,type AS link_type,status,create_time",
    )
    .bind(id)
    .fetch_optional(&mut *transaction)
    .await?
    .ok_or_else(absent)?;
    transaction.commit().await?;
    Ok(Json(link))
}
async fn change_link_status(
    State(state): State<AppState>,
    axum::Extension(identity): axum::Extension<AuthenticatedIdentity>,
    Path(id): Path<i64>,
    crate::ContractJson(input): crate::ContractJson<LinkStatusInput>,
) -> ApiResult<AdminLink> {
    let mut transaction = crate::content::begin_mutation(&state.pool, &identity).await?;
    let link = sqlx::query_as(
        "UPDATE resource_path SET status=? WHERE id=?
         RETURNING id,title,classify,cover,url,introduction,type AS link_type,status,create_time",
    )
    .bind(i64::from(input.active))
    .bind(id)
    .fetch_optional(&mut *transaction)
    .await?
    .ok_or_else(absent)?;
    transaction.commit().await?;
    Ok(Json(link))
}
async fn delete_link(
    State(state): State<AppState>,
    axum::Extension(identity): axum::Extension<AuthenticatedIdentity>,
    Path(id): Path<i64>,
) -> ApiResult<DeletionReceipt> {
    let transaction = crate::content::begin_mutation(&state.pool, &identity).await?;
    let deletion = sqlx::query("DELETE FROM resource_path WHERE id=?").bind(id);
    super::finish_delete(transaction, deletion).await
}
