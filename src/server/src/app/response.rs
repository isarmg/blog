//! Product response contracts and HTTP error mapping.
use axum::{
    Json,
    http::StatusCode,
    response::{IntoResponse, Response},
};
use blog_application::error::HttpStatus;
use serde::Serialize;

#[derive(Debug, thiserror::Error)]
pub enum AppError {
    #[error("{1}")]
    Public(HttpStatus, &'static str),
    #[error("数据库操作失败")]
    Database(#[from] sqlx::Error),
    #[error("数据库暂时不可用")]
    DatabaseUnavailable(#[source] sqlx::Error),
    #[error("管理员会话复核失败")]
    AdministratorStore(#[source] blog_application::admin_sqlite::Error),
    #[error("系统时钟早于 Unix 纪元")]
    Clock(#[source] std::time::SystemTimeError),
    #[error("当前时间超出数值范围")]
    TimestampRange(#[source] std::num::TryFromIntError),
    #[error("媒体文件操作失败")]
    Filesystem(#[from] blog_application::fs_safety::Error),
    #[error("服务正在停止")]
    Stopping(#[from] blog_application::server_runtime::WorkClosed),
    #[error("{message}")]
    Task {
        message: &'static str,
        #[source]
        source: tokio::task::JoinError,
    },
    #[error("{message}")]
    Busy {
        message: &'static str,
        #[source]
        source: tokio::time::error::Elapsed,
    },
    #[error("文章密码应为 12 至 1024 字节且不含控制字符")]
    InvalidPassword(#[source] blog_application::admin_auth::Error),
    #[error("请求标识无效")]
    InvalidIdempotencyKey(#[from] crate::content::IdempotencyKeyError),
    #[error("密码计算失败")]
    Password(#[from] blog_application::admin_auth::Error),
    #[error("文件名编码无效")]
    FileNameHeader(#[source] axum::http::header::ToStrError),
    #[error("文件名编码无效")]
    FileNameEncoding(#[source] std::str::Utf8Error),
    #[error("媒体地址无效")]
    MediaUrl(#[source] url::ParseError),
    #[error("随机封面必须是图片地址数组或每行一个地址")]
    MediaCovers(#[source] serde_json::Error),
    #[error("信笺存储内容无效")]
    StoredLetter(#[source] serde_json::Error),
    #[error("媒体删除日志名称无效")]
    InvalidDeletionJournal,
    #[error("媒体删除日志名称编码无效")]
    DeletionJournalEncoding(#[source] std::str::Utf8Error),
    #[error("媒体删除失败且事务回滚失败")]
    DeletionRollback {
        #[source]
        operation: Box<Self>,
        rollback: sqlx::Error,
    },
    #[error("媒体删除失败且文件恢复失败")]
    DeletionRecovery {
        #[source]
        operation: Box<Self>,
        recovery: Box<Self>,
    },
}
impl AppError {
    fn status(&self) -> HttpStatus {
        match self {
            Self::Public(status, _) => *status,
            Self::Stopping(_) | Self::Busy { .. } | Self::DatabaseUnavailable(_) => {
                HttpStatus::ServiceUnavailable
            }
            Self::StoredLetter(_) => HttpStatus::Conflict,
            Self::FileNameHeader(_)
            | Self::FileNameEncoding(_)
            | Self::MediaUrl(_)
            | Self::MediaCovers(_)
            | Self::InvalidPassword(_)
            | Self::InvalidIdempotencyKey(_) => HttpStatus::BadRequest,
            Self::Database(_)
            | Self::AdministratorStore(_)
            | Self::Clock(_)
            | Self::TimestampRange(_)
            | Self::Filesystem(_)
            | Self::Task { .. }
            | Self::Password(_)
            | Self::InvalidDeletionJournal
            | Self::DeletionJournalEncoding(_)
            | Self::DeletionRollback { .. }
            | Self::DeletionRecovery { .. } => HttpStatus::Internal,
        }
    }

    pub(crate) fn envelope(&self) -> blog_application::error::ErrorEnvelope {
        blog_application::error::ErrorEnvelope::with_code(
            self.status().error_code(),
            self.to_string(),
        )
    }
}
impl IntoResponse for AppError {
    fn into_response(self) -> Response {
        use std::error::Error as _;
        if self.source().is_some() {
            tracing::error!(
                event = "blog.http.operation_failed",
                component = "http",
                error_code = self.status().code(),
                operation = %self,
                "request operation failed"
            );
        }
        let envelope = self.envelope();
        let status = StatusCode::from_u16(self.status().status())
            .expect("invariant: HTTP error statuses are valid");
        let mut response = (status, Json(envelope)).into_response();
        response.headers_mut().insert(
            axum::http::header::CACHE_CONTROL,
            axum::http::HeaderValue::from_static("no-store, private, max-age=0"),
        );
        response
    }
}
pub(crate) type ApiResult<T> = Result<Json<T>, AppError>;

pub(crate) fn invalid(message: &'static str) -> AppError {
    AppError::Public(HttpStatus::BadRequest, message)
}
pub(crate) fn absent() -> AppError {
    AppError::Public(HttpStatus::NotFound, "内容不存在")
}

#[derive(Serialize)]
pub(crate) struct DeletionReceipt {
    deleted: bool,
}

impl DeletionReceipt {
    pub(crate) const CONFIRMED: Self = Self { deleted: true };
}
