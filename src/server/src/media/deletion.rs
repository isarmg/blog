//! Keep the database row and quarantined media consistent across deletion failures.

use super::{
    formats::MediaFilename,
    references::referenced,
    storage::{not_found, reconcile_deletion, recover_failed_deletion},
};
use crate::{AppError, AppState};
use blog_application::{admin_core::AuthenticatedIdentity, error::HttpStatus};

#[derive(sqlx::FromRow)]
struct StoredMedia {
    path: Option<String>,
    kind: Option<String>,
    store_type: Option<String>,
}

impl StoredMedia {
    fn filename_for(&self, expected_path: &str) -> Result<MediaFilename, AppError> {
        let path = self.path.as_deref();
        let filename = path
            .and_then(|path| path.strip_prefix("/media/").and_then(MediaFilename::parse))
            .filter(|filename| {
                self.kind.as_deref() == Some(filename.format().kind().resource_type())
            })
            .filter(|_| self.store_type.as_deref() == Some("local"))
            .ok_or(AppError::Public(
                HttpStatus::Conflict,
                "仅可删除本站上传的图片或视频",
            ))?;
        if path != Some(expected_path) {
            return Err(AppError::Public(
                HttpStatus::Conflict,
                "文件记录已经改变，请刷新后重试",
            ));
        }
        Ok(filename)
    }
}

pub(super) async fn remove(
    state: &AppState,
    identity: &AuthenticatedIdentity,
    id: i64,
    expected_path: &str,
) -> Result<(), AppError> {
    let _operation = state.media_operations.lock().await;
    let mut transaction = crate::content::begin_mutation(&state.pool, identity).await?;
    let resource: StoredMedia =
        sqlx::query_as("SELECT path,type AS kind,store_type FROM resource WHERE id=?")
            .bind(id)
            .fetch_optional(&mut *transaction)
            .await?
            .ok_or_else(crate::absent)?;
    let filename = resource.filename_for(expected_path)?;
    if referenced(&mut transaction, &filename).await? {
        return Err(AppError::Public(
            HttpStatus::Conflict,
            "媒体仍被站内内容引用，请先移除引用",
        ));
    }
    let media = state.media.clone();
    let name = filename.clone();
    let (directory, moved) = tokio::task::spawn_blocking(move || {
        use blog_application::fs_safety::{NoClobberPublish, PrivateDirectory};
        let directory = std::sync::Arc::new(PrivateDirectory::open_existing(media)?);
        let moved = NoClobberPublish::publish(
            &directory,
            &name.entry_name().as_relative(),
            &name.deletion_name().as_relative(),
        );
        Ok::<_, blog_application::fs_safety::Error>((directory, moved))
    })
    .await
    .map_err(|source| AppError::Task {
        message: "媒体删除失败",
        source,
    })??;
    let deletion = async {
        match moved {
            Ok(()) => {}
            // A row whose upload has already disappeared can still be removed.
            Err(error) if not_found(&error) => {}
            Err(error) => return Err(error.into()),
        }
        sqlx::query("DELETE FROM resource WHERE id=?")
            .bind(id)
            .execute(&mut *transaction)
            .await?;
        Ok::<_, AppError>(())
    }
    .await;
    if let Err(operation) = deletion {
        if let Err(rollback) = transaction.rollback().await {
            return Err(AppError::DeletionRollback {
                operation: Box::new(operation),
                rollback,
            });
        }
        return Err(recover_failed_deletion(&state.pool, &directory, &filename, operation).await);
    }
    if let Err(error) = transaction.commit().await {
        return Err(
            recover_failed_deletion(&state.pool, &directory, &filename, error.into()).await,
        );
    }
    reconcile_deletion(&state.pool, &directory, &filename).await?;
    Ok(())
}
