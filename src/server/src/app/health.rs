//! HTTP health and readiness probes.
use super::AppError;
use crate::{PRODUCT_ID, schema};
use axum::{
    Json,
    extract::State,
    http::{StatusCode, header},
    response::{IntoResponse, Response},
};
use sqlx::SqlitePool;

pub(super) async fn health(State(pool): State<SqlitePool>) -> Response {
    match sqlx::query("SELECT 1")
        .execute(&pool)
        .await
    {
        Ok(_) => {
            Json(serde_json::json!({"status":"ready","application":PRODUCT_ID,"schema_identity":schema::current_identity()})).into_response()
        }
        Err(error) => AppError::DatabaseUnavailable(error).into_response(),
    }
}

pub(super) async fn readiness(State(pool): State<SqlitePool>) -> Response {
    let (status, body) = if database_ready(&pool).await {
        (StatusCode::OK, r#"{"ready":true}"#)
    } else {
        (StatusCode::SERVICE_UNAVAILABLE, r#"{"ready":false}"#)
    };
    (status, [(header::CONTENT_TYPE, "application/json")], body).into_response()
}

#[derive(Debug)]
enum DatabaseProbeFailure {
    Database,
    Io,
    PoolClosed,
    PoolTimedOut,
    WorkerCrashed,
    Driver,
}

async fn database_ready(pool: &SqlitePool) -> bool {
    match sqlx::query("SELECT 1").execute(pool).await {
        Ok(_) => true,
        Err(error) => {
            #[expect(
                clippy::wildcard_enum_match_arm,
                reason = "SQLx errors are non-exhaustive; remaining variants share the driver failure category"
            )]
            let (failure, io_kind, database_kind) = match &error {
                sqlx::Error::Database(source) => {
                    (DatabaseProbeFailure::Database, None, Some(source.kind()))
                }
                sqlx::Error::Io(source) => (DatabaseProbeFailure::Io, Some(source.kind()), None),
                sqlx::Error::PoolClosed => (DatabaseProbeFailure::PoolClosed, None, None),
                sqlx::Error::PoolTimedOut => (DatabaseProbeFailure::PoolTimedOut, None, None),
                sqlx::Error::WorkerCrashed => (DatabaseProbeFailure::WorkerCrashed, None, None),
                _ => (DatabaseProbeFailure::Driver, None, None),
            };
            tracing::warn!(
                ?failure,
                ?io_kind,
                ?database_kind,
                "database health probe failed"
            );
            false
        }
    }
}
