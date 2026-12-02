use super::{PageQuery, PageResult};
use crate::{ApiResult, AppState};
use axum::{Json, Router, extract::State, routing::get};
use blog_application::server_cli::ContractQuery as Query;
use serde::Serialize;

pub(super) fn admin_routes() -> Router<AppState> {
    Router::new().route("/api/v1/content/resources", get(list))
}

#[derive(Serialize, sqlx::FromRow)]
struct MediaFile {
    id: i64,
    original_name: Option<String>,
    path: Option<String>,
    resource_type: Option<String>,
    size: Option<i64>,
    status: Option<i64>,
    create_time: Option<String>,
}
async fn list(
    State(state): State<AppState>,
    Query(query): Query<PageQuery>,
) -> ApiResult<PageResult<MediaFile>> {
    let pagination = query.admin_bounds();
    let transaction = state.pool.begin().await?;
    let count = sqlx::query_scalar("SELECT COUNT(*) FROM resource");
    let rows = sqlx::query_as(
        "SELECT id,original_name,path,type AS resource_type,size,status,create_time FROM resource ORDER BY id DESC LIMIT ? OFFSET ?",
    );
    pagination.fetch(transaction, count, rows).await.map(Json)
}
