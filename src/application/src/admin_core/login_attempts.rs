//! Fixed-window admission shared by every service using one administrator store.

use std::sync::Mutex;
use tokio::time::Instant;

use super::{LOGIN_ATTEMPTS_MAX, LOGIN_ATTEMPTS_WINDOW};

#[derive(Debug, Default)]
pub struct AuthenticationState {
    window: Mutex<Option<Window>>,
}

#[derive(Debug)]
struct Window {
    started_at: Instant,
    admitted: u32,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq, thiserror::Error)]
pub enum AuthenticationStateError<StoreError>
where
    StoreError: std::error::Error + Send + Sync + 'static,
{
    #[error("authentication admission state is unavailable")]
    Unavailable,
    #[error("failed to load authentication admission state")]
    Store(#[source] StoreError),
}

#[derive(Clone, Copy, Debug, Eq, PartialEq, thiserror::Error)]
#[error("administrator login attempts exceeded; retry after {retry_after_seconds} seconds")]
pub struct LoginAttemptsExceeded {
    pub retry_after_seconds: u64,
}

impl AuthenticationState {
    #[must_use]
    pub fn new() -> Self {
        Self::default()
    }

    /// Call exactly once before credential lookup or password verification.
    /// Success never clears the window. Rejections do not extend it.
    /// # Errors
    /// The shared login attempt window is full.
    /// # Panics
    /// A previous caller poisoned the admission lock.
    pub fn admit_login_attempt(&self) -> Result<(), LoginAttemptsExceeded> {
        let mut window = self
            .window
            .lock()
            .expect("authentication admission lock poisoned");
        let now = Instant::now();
        let current = window.get_or_insert(Window {
            started_at: now,
            admitted: 0,
        });
        let remaining =
            LOGIN_ATTEMPTS_WINDOW.saturating_sub(now.duration_since(current.started_at));
        if remaining.is_zero() {
            *current = Window {
                started_at: now,
                admitted: 0,
            };
        } else if current.admitted == LOGIN_ATTEMPTS_MAX {
            let retry_after_seconds =
                remaining.as_secs() + u64::from(remaining.subsec_nanos() != 0);
            return Err(LoginAttemptsExceeded {
                retry_after_seconds,
            });
        }
        current.admitted += 1;
        Ok(())
    }

    pub(crate) fn can_retire(&self) -> bool {
        self.window
            .lock()
            .expect("authentication admission lock poisoned")
            .as_ref()
            .is_none_or(|window| {
                Instant::now().duration_since(window.started_at) >= LOGIN_ATTEMPTS_WINDOW
            })
    }
}

#[path = "../../../../test/application/unit/admin_core/login_attempts/tests.rs"]
#[cfg(test)]
mod tests;
