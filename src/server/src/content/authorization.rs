//! Authorize content writes and acknowledge deletions after commit.

use crate::{ApiResult, AppError, DeletionReceipt, absent};
use blog_application::{
    admin_core::AuthenticatedIdentity,
    admin_sqlite::{AuthorizedWriteError, begin_authorized_write},
    error::HttpStatus,
};
use sqlx::{Sqlite, SqlitePool, SqliteTransaction, query::Query, sqlite::SqliteArguments};

pub(crate) async fn begin_mutation(
    pool: &SqlitePool,
    identity: &AuthenticatedIdentity,
) -> Result<SqliteTransaction<'static>, AppError> {
    let (transaction, _) = begin_authorized_write(pool, identity, 0)
        .await
        .map_err(|error| match error {
            AuthorizedWriteError::Begin(source) => AppError::Database(source),
            AuthorizedWriteError::Clock(source) => AppError::Clock(source),
            AuthorizedWriteError::TimestampRange(source) => AppError::TimestampRange(source),
            AuthorizedWriteError::Check(source) => AppError::AdministratorStore(source),
            AuthorizedWriteError::Unauthorized => {
                AppError::Public(HttpStatus::Unauthorized, "管理员会话已失效，请重新登录")
            }
        })?;
    Ok(transaction)
}

pub(super) async fn finish_delete(
    mut transaction: SqliteTransaction<'_>,
    deletion: Query<'_, Sqlite, SqliteArguments>,
) -> ApiResult<DeletionReceipt> {
    if deletion.execute(&mut *transaction).await?.rows_affected() == 0 {
        return Err(absent());
    }
    transaction.commit().await?;
    Ok(axum::Json(DeletionReceipt::CONFIRMED))
}
