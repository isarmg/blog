mod media;

use crate::{ApiResult, AppError, AppState, invalid};
use axum::{Json, Router, extract::State, routing::get};
use blog_application::{admin_core::AuthenticatedIdentity, error::HttpStatus};
use serde::{Deserialize, Serialize};

pub(super) fn public_routes() -> Router<AppState> {
    Router::new().route("/api/v1/site", get(site_info))
}

pub(super) fn admin_routes() -> Router<AppState> {
    Router::new().route("/api/v1/content/site", get(admin_site).put(update_site))
}

const READ_SITE: &str =
    "SELECT web_name,web_title,notices,background_image,avatar,random_cover,media
                         FROM web_info ORDER BY id LIMIT 1";

#[derive(Default, Serialize, sqlx::FromRow)]
struct SiteInfo {
    web_name: Option<String>,
    web_title: Option<String>,
    notices: Option<String>,
    background_image: Option<String>,
    avatar: Option<String>,
    random_cover: Option<String>,
    media: sqlx::types::Json<media::SiteMedia>,
}
async fn site_info(State(state): State<AppState>) -> ApiResult<SiteInfo> {
    let site = sqlx::query_as(READ_SITE)
        .fetch_optional(&state.pool)
        .await?
        .unwrap_or_else(|| SiteInfo {
            web_name: Some("blog".into()),
            web_title: Some("相信记录的力量".into()),
            ..SiteInfo::default()
        });
    Ok(Json(site))
}

#[derive(Serialize, sqlx::FromRow)]
struct AdminSite {
    author_name: String,
    #[serde(flatten)]
    #[sqlx(flatten)]
    site: SiteInfo,
}
async fn admin_site(State(state): State<AppState>) -> ApiResult<AdminSite> {
    // The author and the first site row share this statement's read snapshot.
    let site = sqlx::query_as(
        "SELECT COALESCE(author.username,'') AS author_name,
                site.web_name,site.web_title,site.notices,site.background_image,
                site.avatar,site.random_cover,
                CASE WHEN site.id IS NULL THEN '{}' ELSE site.media END AS media
         FROM user AS author
         LEFT JOIN web_info AS site ON site.id=(SELECT id FROM web_info ORDER BY id LIMIT 1)
         WHERE author.user_type=0 AND author.deleted=0 AND author.user_status=1
         ORDER BY author.id LIMIT 1",
    )
    .fetch_optional(&state.pool)
    .await?
    .ok_or(AppError::Public(HttpStatus::Conflict, "缺少站点作者账号"))?;
    Ok(Json(site))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct SiteInput {
    author_name: String,
    web_name: String,
    web_title: Option<String>,
    notices: Option<String>,
    background_image: Option<String>,
    avatar: Option<String>,
    random_cover: Option<String>,
    media: media::SiteMedia,
}
async fn update_site(
    State(state): State<AppState>,
    axum::Extension(identity): axum::Extension<AuthenticatedIdentity>,
    crate::ContractJson(mut input): crate::ContractJson<SiteInput>,
) -> ApiResult<AdminSite> {
    input.media.normalize()?;
    media::normalize_url(&mut input.background_image)?;
    media::normalize_url(&mut input.avatar)?;
    media::normalize_covers(&mut input.random_cover)?;
    let author_name = input.author_name.trim();
    if author_name.is_empty()
        || author_name.chars().count() > 100
        || input.web_name.trim().is_empty()
        || input.web_name.chars().count() > 100
        || input
            .web_title
            .as_deref()
            .is_some_and(|v| v.chars().count() > 200)
        || [&input.notices, &input.random_cover]
            .iter()
            .any(|item| item.as_deref().is_some_and(|v| v.len() > 16384))
    {
        return Err(invalid("站点信息无效"));
    }
    let mut transaction = crate::content::begin_mutation(&state.pool, &identity).await?;
    let author = crate::site_author_id(&mut *transaction).await?;
    let author_updated = sqlx::query(
        "UPDATE user SET username=?1,update_time=CURRENT_TIMESTAMP WHERE id=?2
         AND NOT EXISTS (SELECT 1 FROM user WHERE username=?1 AND id<>?2)",
    )
    .bind(author_name)
    .bind(author)
    .execute(&mut *transaction)
    .await?;
    if author_updated.rows_affected() == 0 {
        return Err(AppError::Public(HttpStatus::Conflict, "作者展示名已被使用"));
    }
    // A NULL rowid creates the first site row; otherwise update the same row read by READ_SITE.
    let site = sqlx::query_as(
        "INSERT INTO web_info(id,web_name,web_title,notices,background_image,avatar,random_cover,media,status)
         VALUES((SELECT id FROM web_info ORDER BY id LIMIT 1),?,?,?,?,?,?,?,1)
         ON CONFLICT(id) DO UPDATE SET web_name=excluded.web_name,web_title=excluded.web_title,
         notices=excluded.notices,background_image=excluded.background_image,avatar=excluded.avatar,
         random_cover=excluded.random_cover,media=excluded.media
         RETURNING web_name,web_title,notices,background_image,avatar,random_cover,media",
    )
    .bind(input.web_name)
    .bind(input.web_title)
    .bind(input.notices)
    .bind(input.background_image)
    .bind(input.avatar)
    .bind(input.random_cover)
    .bind(sqlx::types::Json(input.media))
    .fetch_one(&mut *transaction)
    .await?;
    transaction.commit().await?;
    Ok(Json(AdminSite {
        author_name: author_name.to_owned(),
        site,
    }))
}
