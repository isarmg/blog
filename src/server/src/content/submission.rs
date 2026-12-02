//! Replay an administrator's original creation inside its authorized write transaction.

use super::input::IdempotentRequest;
use crate::AppError;
use blog_application::error::HttpStatus;
use sqlx::SqliteTransaction;

pub(super) enum Submission {
    Article,
    ArticleUpdate,
    Note,
}

impl Submission {
    pub(super) async fn replay(
        &self,
        transaction: &mut SqliteTransaction<'_>,
        request: Option<&IdempotentRequest<'_>>,
    ) -> Result<Option<i64>, AppError> {
        let Some(request) = request else {
            return Ok(None);
        };
        let (select, reused, deleted) = match self {
            Self::Article => (
                "SELECT s.request_hash,CASE WHEN a.deleted=0 THEN s.article_id END
                 FROM article_submission s JOIN article a ON a.id=s.article_id WHERE s.request_id=?",
                "文章请求已使用或文章已删除",
                "文章请求已使用或文章已删除",
            ),
            Self::ArticleUpdate => (
                "SELECT request_hash,news_id FROM article_news_submission WHERE request_id=?",
                "进展请求标识已用于不同内容",
                "原进展已删除，不会重复发表",
            ),
            Self::Note => (
                "SELECT request_hash,note_id FROM note_submission WHERE request_id=?",
                "动态请求标识已用于不同内容",
                "原动态已删除，不会重复发表",
            ),
        };
        let previous: Option<(Vec<u8>, Option<i64>)> = sqlx::query_as(select)
            .bind(request.key.as_str())
            .fetch_optional(&mut **transaction)
            .await?;
        let Some((hash, id)) = previous else {
            return Ok(None);
        };
        if hash != request.hash {
            return Err(AppError::Public(HttpStatus::Conflict, reused));
        }
        id.map(Some)
            .ok_or(AppError::Public(HttpStatus::Conflict, deleted))
    }

    pub(super) async fn record(
        &self,
        transaction: &mut SqliteTransaction<'_>,
        request: Option<IdempotentRequest<'_>>,
        id: i64,
    ) -> Result<(), AppError> {
        let Some(request) = request else {
            return Ok(());
        };
        let insert = match self {
            Self::Article => {
                "INSERT INTO article_submission(request_id,request_hash,article_id) VALUES(?,?,?)"
            }
            Self::ArticleUpdate => {
                "INSERT INTO article_news_submission(request_id,request_hash,news_id) VALUES(?,?,?)"
            }
            Self::Note => {
                "INSERT INTO note_submission(request_id,request_hash,note_id) VALUES(?,?,?)"
            }
        };
        sqlx::query(insert)
            .bind(request.key.as_str())
            .bind(request.hash.as_slice())
            .bind(id)
            .execute(&mut **transaction)
            .await?;
        Ok(())
    }
}
