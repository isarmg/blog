use axum::{Json, Router, extract::State, routing::get};
use blog_application::admin_core::AuthenticatedIdentity;
use serde::{Deserialize, Serialize};

use crate::{ApiResult, AppState, invalid};

#[derive(Deserialize)]
#[serde(rename_all = "lowercase")]
enum HomeKind {
    Latest,
    Recommended,
    Category,
}

enum SectionKind {
    Latest,
    Recommended,
    Category(i64),
}

impl SectionKind {
    fn database_fields(&self) -> (&'static str, Option<i64>) {
        match *self {
            Self::Latest => ("latest", None),
            Self::Recommended => ("recommended", None),
            Self::Category(id) => ("category", Some(id)),
        }
    }
}

#[derive(Serialize, sqlx::FromRow)]
struct HomeSection {
    id: i64,
    title: String,
    kind: String,
    sort_id: Option<i64>,
    priority: i64,
    enabled: bool,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct SectionInput {
    title: String,
    kind: HomeKind,
    sort_id: Option<i64>,
    priority: i64,
    enabled: bool,
}

struct Section {
    title: String,
    kind: SectionKind,
    priority: i64,
    enabled: bool,
}

impl TryFrom<SectionInput> for Section {
    type Error = crate::AppError;

    fn try_from(input: SectionInput) -> Result<Self, Self::Error> {
        let title = input.title.trim();
        // SQLite's length(title) treats a leading NUL as an empty title.
        if title.is_empty()
            || title.starts_with('\0')
            || title.chars().count() > 32
            || !(-1000..=1000).contains(&input.priority)
        {
            return Err(invalid("栏目配置无效"));
        }
        let kind = match (input.kind, input.sort_id) {
            (HomeKind::Latest, None) => SectionKind::Latest,
            (HomeKind::Recommended, None) => SectionKind::Recommended,
            (HomeKind::Category, Some(id)) => SectionKind::Category(id),
            (HomeKind::Latest | HomeKind::Recommended, Some(_)) | (HomeKind::Category, None) => {
                return Err(invalid("栏目配置无效"));
            }
        };
        Ok(Self {
            title: title.to_owned(),
            kind,
            priority: input.priority,
            enabled: input.enabled,
        })
    }
}

pub(super) fn public_routes() -> Router<AppState> {
    Router::new().route("/api/v1/home-sections", get(public_sections))
}

pub(super) fn admin_routes() -> Router<AppState> {
    Router::new().route(
        "/api/v1/content/home-sections",
        get(admin_sections).put(save_sections),
    )
}

async fn public_sections(State(state): State<AppState>) -> ApiResult<Vec<HomeSection>> {
    Ok(Json(sqlx::query_as("SELECT id,title,kind,sort_id,priority,enabled FROM home_sections WHERE enabled=1 ORDER BY priority,id")
        .fetch_all(&state.pool).await?))
}

const READ_ALL_SECTIONS: &str =
    "SELECT id,title,kind,sort_id,priority,enabled FROM home_sections ORDER BY priority,id";

async fn admin_sections(State(state): State<AppState>) -> ApiResult<Vec<HomeSection>> {
    Ok(Json(
        sqlx::query_as(READ_ALL_SECTIONS)
            .fetch_all(&state.pool)
            .await?,
    ))
}

async fn save_sections(
    State(state): State<AppState>,
    axum::Extension(identity): axum::Extension<AuthenticatedIdentity>,
    crate::ContractJson(input): crate::ContractJson<Vec<SectionInput>>,
) -> ApiResult<Vec<HomeSection>> {
    if input.is_empty() || input.len() > 12 || !input.iter().any(|item| item.enabled) {
        return Err(invalid("请保留至少一个启用的栏目，最多 12 个"));
    }
    let sections = input
        .into_iter()
        .map(Section::try_from)
        .collect::<Result<Vec<_>, _>>()?;
    let category_ids: Vec<_> = sections
        .iter()
        .filter_map(|section| match section.kind {
            SectionKind::Category(id) => Some(id),
            SectionKind::Latest | SectionKind::Recommended => None,
        })
        .collect();
    let mut tx = crate::content::begin_mutation(&state.pool, &identity).await?;
    if !category_ids.is_empty()
        && sqlx::query_scalar::<_, bool>(
            "SELECT EXISTS(SELECT 1 FROM json_each(?) AS requested
               WHERE NOT EXISTS(SELECT 1 FROM sort WHERE id=requested.value))",
        )
        .bind(sqlx::types::Json(category_ids))
        .fetch_one(&mut *tx)
        .await?
    {
        return Err(invalid("栏目所选分类不存在"));
    }
    sqlx::query("DELETE FROM home_sections")
        .execute(&mut *tx)
        .await?;
    let mut insert = sqlx::QueryBuilder::<sqlx::Sqlite>::new(
        "INSERT INTO home_sections(title,kind,sort_id,priority,enabled) ",
    );
    insert.push_values(sections, |mut values, item| {
        let (kind, sort_id) = item.kind.database_fields();
        values
            .push_bind(item.title)
            .push_bind(kind)
            .push_bind(sort_id)
            .push_bind(item.priority)
            .push_bind(item.enabled);
    });
    insert.build().execute(&mut *tx).await?;
    let sections = sqlx::query_as(READ_ALL_SECTIONS)
        .fetch_all(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(Json(sections))
}
