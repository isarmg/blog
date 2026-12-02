//! Revalidate revocable authority after acquiring the SQLite writer lock.

use super::{Error, session_authorized_on_connection};
use crate::admin_core::AuthenticatedIdentity;
use sqlx::{SqlitePool, SqliteTransaction};
use std::time::{SystemTime, UNIX_EPOCH};

#[derive(Debug, thiserror::Error)]
pub enum AuthorizedWriteError {
    #[error("begin administrator write transaction")]
    Begin(#[source] sqlx::Error),
    #[error("system clock is before the Unix epoch")]
    Clock(#[source] std::time::SystemTimeError),
    #[error("current timestamp is out of range")]
    TimestampRange(#[source] std::num::TryFromIntError),
    #[error("revalidate administrator session")]
    Check(#[source] Error),
    #[error("administrator session is no longer authorized")]
    Unauthorized,
}

/// Return a write transaction and the timestamp at which its authority was checked.
/// Account changes can carry the request timestamp as a lower bound.
///
/// # Errors
/// The write lock or clock is unavailable, or the session is invalid or revoked.
pub async fn begin_authorized_write(
    pool: &SqlitePool,
    identity: &AuthenticatedIdentity,
    earliest_micros: u64,
) -> Result<(SqliteTransaction<'static>, u64), AuthorizedWriteError> {
    let mut transaction = pool
        .begin_with("BEGIN IMMEDIATE")
        .await
        .map_err(AuthorizedWriteError::Begin)?;
    let elapsed = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(AuthorizedWriteError::Clock)?;
    let now = u64::try_from(elapsed.as_micros())
        .map_err(AuthorizedWriteError::TimestampRange)?
        .max(earliest_micros);
    if !session_authorized_on_connection(&mut transaction, identity, now)
        .await
        .map_err(AuthorizedWriteError::Check)?
    {
        return Err(AuthorizedWriteError::Unauthorized);
    }
    Ok((transaction, now))
}
