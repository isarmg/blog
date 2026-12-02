//! Compose public and authenticated content routes.
use crate::{AppState, DeletionReceipt};
use axum::{
    Router,
    routing::{get, post},
};

macro_rules! listed_articles {
    () => {
        "deleted=0 AND (view_status=1 OR password IS NOT NULL)"
    };
}

mod articles;
mod authorization;
mod catalog;
mod comments;
mod guestbook;
mod home;
mod input;
mod letter;
mod links;
mod love_journal;
mod media_library;
mod notes;
mod pagination;
mod site;
mod statistics;

pub(crate) use authorization::begin_mutation;
pub(crate) use input::IdempotencyKeyError;
use pagination::{PageQuery, PageResult};

async fn finish_delete(
    mut transaction: sqlx::Transaction<'_, sqlx::Sqlite>,
    deletion: sqlx::query::Query<'_, sqlx::Sqlite, sqlx::sqlite::SqliteArguments>,
) -> crate::ApiResult<DeletionReceipt> {
    if deletion.execute(&mut *transaction).await?.rows_affected() == 0 {
        return Err(crate::absent());
    }
    transaction.commit().await?;
    Ok(axum::Json(DeletionReceipt::CONFIRMED))
}

pub fn public_routes() -> Router<AppState> {
    Router::new()
        .route("/api/v1/site", get(site::site_info))
        .route("/api/v1/letter", get(letter::public_letter))
        .merge(articles::public_routes())
        .route("/api/v1/categories", get(catalog::categories))
        .route("/api/v1/site/stats", get(catalog::public_site_stats))
        .route("/api/v1/labels", get(catalog::public_labels))
        .merge(comments::public_routes())
        .route("/api/v1/notes/page", get(notes::note_page))
        .route("/api/v1/tree-hole", get(guestbook::tree_hole))
        .route(
            "/api/v1/tree-hole/guest",
            post(guestbook::create_guest_tree_hole),
        )
        .route("/api/v1/links/page", get(links::link_page))
        .route("/api/v1/links/classes", get(links::link_classes))
        .route("/api/v1/family", get(love_journal::list_public))
        .merge(home::public_routes())
}

pub fn admin_routes() -> Router<AppState> {
    Router::new()
        .route(
            "/api/v1/content/letter",
            get(letter::admin_letter).put(letter::save_letter),
        )
        .merge(articles::admin_routes())
        .route("/api/v1/content/categories", post(catalog::create_category))
        .route(
            "/api/v1/content/categories/{id}",
            axum::routing::put(catalog::update_category).delete(catalog::delete_category),
        )
        .merge(comments::admin_routes())
        .route(
            "/api/v1/content/site",
            get(site::admin_site).put(site::update_site),
        )
        .route(
            "/api/v1/content/labels",
            get(catalog::admin_labels).post(catalog::create_label),
        )
        .route(
            "/api/v1/content/labels/{id}",
            axum::routing::put(catalog::update_label).delete(catalog::delete_label),
        )
        .route("/api/v1/content/statistics", get(statistics::statistics))
        .route("/api/v1/content/resources", get(media_library::list))
        .route(
            "/api/v1/content/links",
            get(links::content_links).post(links::create_link),
        )
        .route(
            "/api/v1/content/links/{id}",
            axum::routing::put(links::update_link).delete(links::delete_link),
        )
        .route(
            "/api/v1/content/links/{id}/status",
            axum::routing::put(links::change_link_status),
        )
        .route(
            "/api/v1/content/tree-hole",
            get(guestbook::content_tree_hole),
        )
        .route(
            "/api/v1/content/notes",
            get(notes::content_notes).post(notes::create_admin_note),
        )
        .route(
            "/api/v1/content/notes/{id}",
            axum::routing::put(notes::update_admin_note).delete(notes::delete_note),
        )
        .route(
            "/api/v1/content/notes/{id}/visibility",
            axum::routing::put(notes::update_note_visibility),
        )
        .route(
            "/api/v1/content/tree-hole/{id}",
            axum::routing::delete(guestbook::delete_tree_hole),
        )
        .route(
            "/api/v1/content/family",
            get(love_journal::list_admin).post(love_journal::create),
        )
        .route(
            "/api/v1/content/family/{id}",
            axum::routing::put(love_journal::edit).delete(love_journal::delete),
        )
        .merge(home::admin_routes())
}
