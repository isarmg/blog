use crate::{ApiResult, AppError, AppState, DeletionReceipt, absent, invalid};
use axum::{
    Json, Router,
    extract::State,
    routing::{get, put},
};
use blog_application::admin_core::AuthenticatedIdentity;
use blog_application::error::HttpStatus;
use blog_application::server_cli::ContractPath as Path;
use serde::{Deserialize, Serialize};

pub(super) fn public_routes() -> Router<AppState> {
    Router::new().route("/api/v1/family", get(list_public))
}

pub(super) fn admin_routes() -> Router<AppState> {
    Router::new()
        .route("/api/v1/content/family", get(list_admin).post(create))
        .route("/api/v1/content/family/{id}", put(edit).delete(delete))
}

#[derive(Serialize, sqlx::FromRow)]
struct PublicLoveJournalEntry {
    id: i64,
    bg_cover: Option<String>,
    man_cover: Option<String>,
    woman_cover: Option<String>,
    man_name: Option<String>,
    woman_name: Option<String>,
    timing: Option<String>,
    countdown_title: Option<String>,
    countdown_time: Option<String>,
    family_info: Option<String>,
}
macro_rules! love_journal_columns {
    () => {
        "id,bg_cover,man_cover,woman_cover,man_name,woman_name,timing,countdown_title,countdown_time,family_info"
    };
}
async fn list_public(State(state): State<AppState>) -> ApiResult<Vec<PublicLoveJournalEntry>> {
    let author = crate::site_author_id(&state.pool).await?;
    Ok(Json(
        sqlx::query_as(concat!(
            "SELECT ",
            love_journal_columns!(),
            " FROM family WHERE user_id=? AND status=1"
        ))
        .bind(author)
        .fetch_all(&state.pool)
        .await?,
    ))
}

#[derive(Serialize, sqlx::FromRow)]
struct AdminLoveJournalEntry {
    #[sqlx(flatten)]
    #[serde(flatten)]
    profile: PublicLoveJournalEntry,
    status: Option<i64>,
}
async fn list_admin(State(state): State<AppState>) -> ApiResult<Vec<AdminLoveJournalEntry>> {
    let author = crate::site_author_id(&state.pool).await?;
    Ok(Json(
        sqlx::query_as(concat!(
            "SELECT ",
            love_journal_columns!(),
            ",status FROM family WHERE user_id=?"
        ))
        .bind(author)
        .fetch_all(&state.pool)
        .await?,
    ))
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct LoveJournalInput {
    bg_cover: Option<String>,
    man_cover: Option<String>,
    woman_cover: Option<String>,
    man_name: String,
    woman_name: String,
    timing: String,
    countdown_title: Option<String>,
    countdown_time: Option<String>,
    family_info: Option<String>,
    status: bool,
}
type LoveJournalWrite = sqlx::query::QueryAs<
    'static,
    sqlx::Sqlite,
    AdminLoveJournalEntry,
    sqlx::sqlite::SqliteArguments,
>;

impl LoveJournalInput {
    fn write_query(self, sql: &'static str, author: i64) -> LoveJournalWrite {
        sqlx::query_as(sql)
            .bind(author)
            .bind(self.bg_cover)
            .bind(self.man_cover)
            .bind(self.woman_cover)
            .bind(self.man_name)
            .bind(self.woman_name)
            .bind(self.timing)
            .bind(self.countdown_title)
            .bind(self.countdown_time)
            .bind(self.family_info)
            .bind(i64::from(self.status))
    }
}
fn valid_image(value: Option<&str>) -> bool {
    value.is_none_or(|v| {
        v.len() <= 2048
            && !v.chars().any(char::is_control)
            && (v.starts_with("https://") || v.starts_with("http://") || v.starts_with("/media/"))
    })
}
fn validate_love_journal(input: &LoveJournalInput) -> Result<(), AppError> {
    let invalid_name = |name: &str| name.trim().is_empty() || name.chars().count() > 32;
    if invalid_name(&input.man_name)
        || invalid_name(&input.woman_name)
        || input.timing.chars().count() > 32
        || [&input.countdown_title, &input.countdown_time]
            .into_iter()
            .flatten()
            .any(|value| value.chars().count() > 32)
        || input
            .family_info
            .as_deref()
            .is_some_and(|v| v.chars().count() > 1024)
        || !valid_image(input.bg_cover.as_deref())
        || !valid_image(input.man_cover.as_deref())
        || !valid_image(input.woman_cover.as_deref())
    {
        return Err(invalid("恋爱笔记内容无效"));
    }
    Ok(())
}
async fn create(
    State(state): State<AppState>,
    axum::Extension(identity): axum::Extension<AuthenticatedIdentity>,
    crate::ContractJson(input): crate::ContractJson<LoveJournalInput>,
) -> ApiResult<AdminLoveJournalEntry> {
    validate_love_journal(&input)?;
    let mut transaction = crate::content::begin_mutation(&state.pool, &identity).await?;
    let author = crate::site_author_id(&mut *transaction).await?;
    let entry = input.write_query(
        concat!(
            "INSERT INTO family(user_id,bg_cover,man_cover,woman_cover,man_name,woman_name,timing,countdown_title,countdown_time,family_info,status)
         SELECT ?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11 WHERE NOT EXISTS (SELECT 1 FROM family WHERE user_id=?1)
         RETURNING ",
            love_journal_columns!(),
            ",status"
        ),
        author,
    )
        .fetch_optional(&mut *transaction)
    .await?
    .ok_or(AppError::Public(HttpStatus::Conflict, "家已创建，请编辑现有资料"))?;
    transaction.commit().await?;
    Ok(Json(entry))
}
async fn edit(
    State(state): State<AppState>,
    axum::Extension(identity): axum::Extension<AuthenticatedIdentity>,
    Path(id): Path<i64>,
    crate::ContractJson(input): crate::ContractJson<LoveJournalInput>,
) -> ApiResult<AdminLoveJournalEntry> {
    validate_love_journal(&input)?;
    let mut transaction = crate::content::begin_mutation(&state.pool, &identity).await?;
    let author = crate::site_author_id(&mut *transaction).await?;
    let entry = input.write_query(
        concat!(
            "UPDATE family SET bg_cover=?2,man_cover=?3,woman_cover=?4,man_name=?5,woman_name=?6,timing=?7,
         countdown_title=?8,countdown_time=?9,family_info=?10,status=?11,update_time=CURRENT_TIMESTAMP
         WHERE id=?12 AND user_id=?1 RETURNING ",
            love_journal_columns!(),
            ",status"
        ),
        author,
    )
    .bind(id)
        .fetch_optional(&mut *transaction)
    .await?
    .ok_or_else(absent)?;
    transaction.commit().await?;
    Ok(Json(entry))
}
async fn delete(
    State(state): State<AppState>,
    axum::Extension(identity): axum::Extension<AuthenticatedIdentity>,
    Path(id): Path<i64>,
) -> ApiResult<DeletionReceipt> {
    let author = crate::site_author_id(&state.pool).await?;
    let transaction = crate::content::begin_mutation(&state.pool, &identity).await?;
    let deletion = sqlx::query("DELETE FROM family WHERE id=? AND user_id=?")
        .bind(id)
        .bind(author);
    super::finish_delete(transaction, deletion).await
}
