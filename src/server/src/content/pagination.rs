//! Use a single SQLite snapshot for page counts and rows.
use crate::{AppError, absent};
use serde::{Deserialize, Serialize};
use sqlx::{
    FromRow, Sqlite, SqliteTransaction,
    query::{QueryAs, QueryScalar},
    sqlite::{SqliteArguments, SqliteRow},
};

#[derive(Serialize)]
pub(super) struct PageResult<T> {
    items: Vec<T>,
    total: i64,
    page: i64,
    size: i64,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct PageQuery {
    pub(super) page: Option<i64>,
    pub(super) size: Option<i64>,
}

impl PageQuery {
    pub(super) fn admin_bounds(self) -> PageBounds {
        self.bounds(20, 100)
    }

    pub(super) fn bounds(self, default_size: i64, max_size: i64) -> PageBounds {
        PageBounds {
            page: self.page.unwrap_or(1).clamp(1, 100_000),
            size: self.size.unwrap_or(default_size).clamp(1, max_size),
        }
    }
}

pub(super) struct PageBounds {
    page: i64,
    size: i64,
}

impl PageBounds {
    // Count matches the unpaginated rows in the caller’s snapshot.
    // A parent-scoped count omits its row if the parent is unavailable.
    // The row query takes LIMIT and OFFSET last.
    pub(super) async fn fetch<T>(
        self,
        mut transaction: SqliteTransaction<'_>,
        count: QueryScalar<'_, Sqlite, i64, SqliteArguments>,
        rows: QueryAs<'_, Sqlite, T, SqliteArguments>,
    ) -> Result<PageResult<T>, AppError>
    where
        T: for<'row> FromRow<'row, SqliteRow> + Send + Unpin,
    {
        let total = count
            .fetch_optional(&mut *transaction)
            .await?
            .ok_or_else(absent)?;
        let offset = (self.page - 1) * self.size;
        let items = if offset < total {
            rows.bind(self.size)
                .bind(offset)
                .fetch_all(&mut *transaction)
                .await?
        } else {
            Vec::new()
        };
        transaction.commit().await?;
        Ok(PageResult {
            items,
            total,
            page: self.page,
            size: self.size,
        })
    }
}
