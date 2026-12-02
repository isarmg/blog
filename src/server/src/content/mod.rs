//! Compose public and authenticated content routes.
use crate::AppState;
use axum::Router;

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
mod submission;

pub(crate) use authorization::begin_mutation;
pub(crate) use input::IdempotencyKeyError;
use pagination::{PageQuery, PageResult};

use authorization::finish_delete;

pub fn public_routes() -> Router<AppState> {
    Router::new()
        .merge(articles::public_routes())
        .merge(catalog::public_routes())
        .merge(comments::public_routes())
        .merge(guestbook::public_routes())
        .merge(home::public_routes())
        .merge(letter::public_routes())
        .merge(links::public_routes())
        .merge(love_journal::public_routes())
        .merge(notes::public_routes())
        .merge(site::public_routes())
}

pub fn admin_routes() -> Router<AppState> {
    Router::new()
        .merge(articles::admin_routes())
        .merge(catalog::admin_routes())
        .merge(comments::admin_routes())
        .merge(guestbook::admin_routes())
        .merge(home::admin_routes())
        .merge(letter::admin_routes())
        .merge(links::admin_routes())
        .merge(love_journal::admin_routes())
        .merge(media_library::admin_routes())
        .merge(notes::admin_routes())
        .merge(site::admin_routes())
        .merge(statistics::admin_routes())
}
