use super::{
    PageQuery, PageResult,
    input::{IdempotencyKey, ShortContent},
};
use crate::content::submission::Submission;
use crate::{ApiResult, AppError, AppState, DeletionReceipt, absent, invalid};
use axum::{
    Json, Router,
    extract::State,
    http::HeaderMap,
    routing::{get, put},
};
use blog_application::admin_core::AuthenticatedIdentity;
use blog_application::server_cli::{ContractPath as Path, ContractQuery as Query};
use serde::{Deserialize, Serialize};

pub(super) fn public_routes() -> Router<AppState> {
    Router::new().route("/api/v1/notes/page", get(note_page))
}

pub(super) fn admin_routes() -> Router<AppState> {
    Router::new()
        .route(
            "/api/v1/content/notes",
            get(content_notes).post(create_admin_note),
        )
        .route(
            "/api/v1/content/notes/{id}",
            put(update_admin_note).delete(delete_note),
        )
        .route(
            "/api/v1/content/notes/{id}/visibility",
            put(update_note_visibility),
        )
}

#[derive(Serialize, sqlx::FromRow)]
struct Note {
    #[sqlx(flatten)]
    #[serde(flatten)]
    fields: NoteFields,
    like_count: i64,
}
async fn note_page(
    State(state): State<AppState>,
    Query(query): Query<PageQuery>,
) -> ApiResult<PageResult<Note>> {
    let pagination = query.bounds(10, 50);
    let mut transaction = state.pool.begin().await?;
    let author = crate::site_author_id(&mut *transaction).await?;
    let count = sqlx::query_scalar(
        "SELECT COUNT(*) FROM wei_yan WHERE type='friend' AND user_id=? AND is_public=1",
    )
    .bind(author);
    let rows = sqlx::query_as(
        "SELECT w.id,w.user_id,(SELECT username FROM user WHERE id=?1) AS username,
                w.content,w.image_path,w.like_count,w.is_public,w.create_time
         FROM wei_yan w WHERE w.type='friend' AND w.user_id=?1 AND w.is_public=1
         ORDER BY w.id DESC LIMIT ?2 OFFSET ?3",
    )
    .bind(author);
    pagination.fetch(transaction, count, rows).await.map(Json)
}

#[derive(Serialize, sqlx::FromRow)]
struct NoteFields {
    id: i64,
    user_id: Option<i64>,
    username: Option<String>,
    content: String,
    image_path: Option<String>,
    is_public: i64,
    create_time: Option<String>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct AdminNoteInput {
    content: ShortContent,
    #[serde(deserialize_with = "Deserialize::deserialize")]
    image_path: Option<String>,
    is_public: bool,
}

async fn validate_note_image(
    transaction: &mut sqlx::Transaction<'_, sqlx::Sqlite>,
    image_path: Option<&str>,
) -> Result<(), AppError> {
    let Some(path) = image_path else {
        return Ok(());
    };
    if !crate::media::is_media_image_path(path) {
        return Err(invalid("动态图片必须选择已上传的本地图片"));
    }
    let registered: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM resource WHERE path=? AND type='image' AND store_type='local'
         AND status=1 AND mime_type IN ('image/png','image/jpeg','image/gif','image/webp'))",
    )
    .bind(path)
    .fetch_one(&mut **transaction)
    .await?;
    if !registered {
        return Err(invalid("动态图片必须选择已上传的本地图片"));
    }
    Ok(())
}

async fn load_admin_note(
    connection: &mut sqlx::SqliteConnection,
    id: i64,
) -> Result<NoteFields, AppError> {
    sqlx::query_as::<_, NoteFields>(
        "SELECT w.id,w.user_id,u.username,w.content,w.image_path,w.is_public,w.create_time FROM wei_yan w LEFT JOIN user u ON u.id=w.user_id WHERE w.id=? AND w.type='friend'",
    )
    .bind(id)
    .fetch_optional(connection)
    .await?
    .ok_or_else(absent)
}

async fn create_admin_note(
    State(state): State<AppState>,
    axum::Extension(identity): axum::Extension<AuthenticatedIdentity>,
    headers: HeaderMap,
    crate::ContractJson(input): crate::ContractJson<AdminNoteInput>,
) -> ApiResult<NoteFields> {
    // Bind the initial normalized draft, independently of later edits to its row.
    let request = IdempotencyKey::from_headers(&headers)?
        .map(|key| key.bind_payload(&(input.content.as_str(), &input.image_path, input.is_public)));
    let mut transaction = crate::content::begin_mutation(&state.pool, &identity).await?;
    if let Some(id) = Submission::Note
        .replay(&mut transaction, request.as_ref())
        .await?
    {
        // Recovery returns the current row even if the original image was removed.
        let note = load_admin_note(&mut transaction, id).await?;
        transaction.commit().await?;
        return Ok(Json(note));
    }
    let author = crate::site_author_id(&mut *transaction).await?;
    validate_note_image(&mut transaction, input.image_path.as_deref()).await?;
    let id = sqlx::query(
        "INSERT INTO wei_yan(user_id,content,image_path,type,is_public) VALUES(?,?,?,'friend',?)",
    )
    .bind(author)
    .bind(input.content.as_str())
    .bind(input.image_path)
    .bind(i64::from(input.is_public))
    .execute(&mut *transaction)
    .await?
    .last_insert_rowid();
    Submission::Note
        .record(&mut transaction, request, id)
        .await?;
    let note = load_admin_note(&mut transaction, id).await?;
    transaction.commit().await?;
    Ok(Json(note))
}

async fn update_admin_note(
    State(state): State<AppState>,
    axum::Extension(identity): axum::Extension<AuthenticatedIdentity>,
    Path(id): Path<i64>,
    crate::ContractJson(input): crate::ContractJson<AdminNoteInput>,
) -> ApiResult<NoteFields> {
    let mut transaction = crate::content::begin_mutation(&state.pool, &identity).await?;
    let exists: bool =
        sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM wei_yan WHERE id=? AND type='friend')")
            .bind(id)
            .fetch_one(&mut *transaction)
            .await?;
    if !exists {
        return Err(absent());
    }
    validate_note_image(&mut transaction, input.image_path.as_deref()).await?;
    sqlx::query(
        "UPDATE wei_yan SET content=?,image_path=?,is_public=? WHERE id=? AND type='friend'",
    )
    .bind(input.content.as_str())
    .bind(input.image_path)
    .bind(i64::from(input.is_public))
    .bind(id)
    .execute(&mut *transaction)
    .await?;
    let note = load_admin_note(&mut transaction, id).await?;
    transaction.commit().await?;
    Ok(Json(note))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct NoteVisibility {
    is_public: bool,
}

async fn update_note_visibility(
    State(state): State<AppState>,
    axum::Extension(identity): axum::Extension<AuthenticatedIdentity>,
    Path(id): Path<i64>,
    crate::ContractJson(input): crate::ContractJson<NoteVisibility>,
) -> ApiResult<NoteFields> {
    let mut transaction = crate::content::begin_mutation(&state.pool, &identity).await?;
    sqlx::query("UPDATE wei_yan SET is_public=? WHERE id=? AND type='friend'")
        .bind(input.is_public)
        .bind(id)
        .execute(&mut *transaction)
        .await?;
    let note = load_admin_note(&mut transaction, id).await?;
    transaction.commit().await?;
    Ok(Json(note))
}

async fn content_notes(
    State(state): State<AppState>,
    Query(query): Query<PageQuery>,
) -> ApiResult<PageResult<NoteFields>> {
    let pagination = query.admin_bounds();
    let transaction = state.pool.begin().await?;
    let count = sqlx::query_scalar("SELECT COUNT(*) FROM wei_yan WHERE type='friend'");
    let rows = sqlx::query_as(
        "SELECT w.id,w.user_id,u.username,w.content,w.image_path,w.is_public,w.create_time FROM wei_yan w LEFT JOIN user u ON u.id=w.user_id WHERE w.type='friend' ORDER BY w.id DESC LIMIT ? OFFSET ?",
    );
    pagination.fetch(transaction, count, rows).await.map(Json)
}
async fn delete_note(
    State(state): State<AppState>,
    axum::Extension(identity): axum::Extension<AuthenticatedIdentity>,
    Path(id): Path<i64>,
) -> ApiResult<DeletionReceipt> {
    let transaction = crate::content::begin_mutation(&state.pool, &identity).await?;
    let deletion = sqlx::query("DELETE FROM wei_yan WHERE id=? AND type='friend'").bind(id);
    super::finish_delete(transaction, deletion).await
}
