//! Compose the product router and set request middleware order.
mod access;
mod health;
mod response;

use crate::{PRODUCT_ID, content, media, static_assets};
use axum::{
    Json, Router, extract::Request, http::StatusCode, middleware::from_fn_with_state,
    response::Response, routing::get,
};
use blog_application::admin_auth::AdministratorOriginMode;
use blog_application::admin_core::AdministratorService;
use blog_application::admin_sqlite::SqliteAdministratorStore;
use sqlx::SqlitePool;
use std::{path::PathBuf, sync::Arc, time::Duration};
use tower_http::{
    services::{ServeDir, ServeFile},
    trace::TraceLayer,
};

pub(crate) use self::access::PublicMutationCapacity;
pub(crate) use self::response::{ApiResult, AppError, DeletionReceipt, absent, invalid};

use self::{
    access::{admin_gate, admit_public_mutation, admit_request},
    health::{health, readiness},
};

pub(crate) type AppState = Arc<RouterState>;
pub(crate) struct RouterState {
    pub(crate) scope: blog_application::server_runtime::WorkScope,
    pub(crate) pool: SqlitePool,
    pub(crate) admin: Arc<AdministratorService<SqliteAdministratorStore>>,
    pub(crate) origin: AdministratorOriginMode,
    pub(crate) media: PathBuf,
    pub(crate) media_operations: Arc<tokio::sync::Mutex<()>>,
    pub(crate) upload_slots: Arc<tokio::sync::Semaphore>,
    pub(crate) public_mutations: Arc<PublicMutationCapacity>,
    pub(crate) password_slots: Arc<tokio::sync::Semaphore>,
}

pub(crate) fn router(state: RouterState, web: Option<PathBuf>) -> Result<Router, crate::Error> {
    let state = Arc::new(state);
    let admin_routes = content::admin_routes()
        .merge(media::admin_routes())
        .route_layer(from_fn_with_state(state.clone(), admin_gate))
        .with_state(state.clone());
    let public_routes = content::public_routes()
        .route_layer(from_fn_with_state(
            state.public_mutations.clone(),
            admit_public_mutation,
        ))
        .with_state(state.clone());
    let web_routes = if let Some(web) = web {
        let entry = web.join("index.html");
        let mut routes = Router::new().fallback_service(ServeDir::new(web));
        for path in PAGE_ROUTES {
            routes = routes.route_service(path, ServeFile::new(&entry));
        }
        routes
    } else {
        let mut routes = Router::new().fallback(static_assets::serve);
        for path in PAGE_ROUTES {
            routes = routes.route(path, get(static_assets::entry));
        }
        routes
    };
    let missing_api = get(|| async { absent() }).fallback(|| async { absent() });
    Ok(web_routes
        .route("/readyz", get(readiness).with_state(state.pool.clone()))
        .route("/api/v1/health", get(health).with_state(state.pool.clone()))
        .merge(public_routes)
        .nest(
            "/media",
            Router::new()
                .fallback_service(
                    ServeDir::new(&state.media).append_index_html_on_directories(false),
                )
                .layer(axum::middleware::from_fn(media::serve_response)),
        )
        .merge(admin_routes)
        .merge(blog_application::admin_axum::administrator_router(
            PRODUCT_ID,
            state.origin,
            state.admin.clone(),
        )?)
        .route("/api", missing_api.clone())
        .route("/api/", missing_api.clone())
        .route("/api/{*path}", missing_api)
        .method_not_allowed_fallback(|| async {
            (
                StatusCode::METHOD_NOT_ALLOWED,
                Json(blog_application::error::ErrorEnvelope::with_code(
                    blog_application::error::ErrorCode::new("method_not_allowed")
                        .expect("static code"),
                    "The request method is not supported by this route.",
                )),
            )
        })
        .layer(
            TraceLayer::new_for_http()
                .make_span_with(|request: &Request| {
                    let request_id = request
                        .extensions()
                        .get::<blog_application::contracts::RequestId>()
                        .expect("invariant: request context middleware assigns every request ID")
                        .as_str();
                    tracing::info_span!("http.request", request_id)
                })
                .on_request(())
                .on_response(
                    |response: &Response, duration: Duration, _: &tracing::Span| {
                        tracing::info!(
                            event = "blog.http.completed",
                            component = "http",
                            status = u64::from(response.status().as_u16()),
                            duration_ms = u64::try_from(duration.as_millis()).unwrap_or(u64::MAX)
                        );
                    },
                )
                .on_body_chunk(())
                .on_eos(())
                .on_failure(()),
        )
        .layer(from_fn_with_state(state.scope.clone(), admit_request))
        .layer(from_fn_with_state(
            blog_application::server_cli::ServiceIdentity::new(PRODUCT_ID)
                .expect("invariant: static service identity is a valid HTTP header"),
            blog_application::server_cli::service_identity_middleware,
        ))
        .layer(axum::middleware::from_fn(
            blog_application::server_cli::request_context_middleware,
        )))
}

const PAGE_ROUTES: &[&str] = &[
    "/admin",
    "/sort",
    "/search",
    "/jotting",
    "/menory",
    "/favorite",
    "/travel",
    "/love",
    "/message",
    "/letter",
    "/article/{id}",
];

#[cfg(test)]
#[path = "../../../../test/server/unit/app_errors.rs"]
mod error_tests;
