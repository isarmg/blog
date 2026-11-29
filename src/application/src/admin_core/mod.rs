//! Framework- and storage-independent administrator control-plane contract.

mod login_attempts;
mod management;
mod records;
mod store;
pub use login_attempts::{AuthenticationState, AuthenticationStateError};
pub use management::{AdministratorManagementContext, AdministratorMutation, ManagementError};

pub use records::{
    AdministratorRecord, AuditOutcome, Identifier, LoginSuccess, SecurityAction,
    SecurityAuditEvent, SessionAndAdministrator, SessionRecord, SessionStatus,
};
pub use store::AdministratorStore;

use crate::error::RequestId;
use std::{
    fmt,
    sync::{Arc, OnceLock},
    time::Duration,
};
use thiserror::Error;
use tokio::sync::Semaphore;

pub const POLICY_REVISION: u32 = 1;
pub const SESSION_IDLE_MICROS: u64 = 30 * 60 * 1_000_000;
pub const SESSION_ABSOLUTE_MICROS: u64 = 12 * 60 * 60 * 1_000_000;
pub const SESSIONS_PER_ADMINISTRATOR: usize = 32;
pub const SESSIONS_GLOBAL: usize = 1_024;
pub const ARGON2_CONCURRENCY: usize = 2;
pub const LOGIN_ATTEMPTS_MAX: u32 = 60;
pub const LOGIN_ATTEMPTS_WINDOW: Duration = Duration::from_secs(60);
pub const LOGIN_ATTEMPTS_SCOPES_MAX: usize = 256;
pub const LOGIN_ATTEMPTS_ERROR_CODE: &str = "auth.login_attempts_exceeded";
pub const ARGON2_ACQUIRE_TIMEOUT_MICROS: u64 = 2 * 1_000_000;
pub const SESSION_LAST_SEEN_WRITE_INTERVAL_MICROS: u64 = 60 * 1_000_000;
pub const DIGEST_BYTES: usize = 32;
pub const IDENTIFIER_MAX_BYTES: usize = 64;
pub const ADMIN_BODY_MAX_BYTES: usize = 16 * 1024;
pub const ADMIN_BODY_TIMEOUT: Duration = Duration::from_secs(10);
pub const ADMIN_BODY_READERS_GLOBAL: usize = 32;
pub const ADMINISTRATORS_REQUIRED: usize = 1;
pub const AUDIT_DETAILS_MAX_BYTES: usize = 16 * 1024;

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct LoginContext {
    pub request_id: Option<RequestId>,
    pub now_micros: u64,
}

impl LoginContext {
    /// # Errors
    /// The login timestamp cannot be persisted.
    pub fn validate(&self) -> Result<(), Error> {
        require_persistable_time(self.now_micros)?;
        Ok(())
    }
}

#[derive(Clone, Eq, PartialEq)]
pub struct AuthenticatedSession {
    pub administrator: crate::contracts::AdministratorSession,
    pub session_token: String,
}

impl fmt::Debug for AuthenticatedSession {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter
            .debug_struct("AuthenticatedSession")
            .field("administrator", &self.administrator)
            .field("session_token", &"[REDACTED]")
            .finish()
    }
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct AuthenticatedIdentity {
    administrator_id: Identifier,
    username: String,
    session_id: Identifier,
    csrf_hash: [u8; DIGEST_BYTES],
}

impl AuthenticatedIdentity {
    #[must_use]
    pub fn administrator_id(&self) -> &Identifier {
        &self.administrator_id
    }

    #[must_use]
    pub fn username(&self) -> &str {
        &self.username
    }

    #[must_use]
    pub fn session_id(&self) -> &Identifier {
        &self.session_id
    }

    #[must_use]
    pub fn csrf_hash(&self) -> &[u8; DIGEST_BYTES] {
        &self.csrf_hash
    }
}

/// Complete storage-independent login/session orchestration. HTTP adapters are
/// intentionally limited to wire validation and error/cookie translation.
#[derive(Debug)]
pub struct AdministratorService<Store> {
    store: Store,
    argon2_slots: Arc<Semaphore>,
}

impl<Store> AdministratorService<Store>
where
    Store: AdministratorStore,
{
    pub fn new(store: Store) -> Self {
        Self {
            store,
            argon2_slots: {
                static SLOTS: OnceLock<Arc<Semaphore>> = OnceLock::new();
                SLOTS
                    .get_or_init(|| Arc::new(Semaphore::new(ARGON2_CONCURRENCY)))
                    .clone()
            },
        }
    }

    pub fn store(&self) -> &Store {
        &self.store
    }

    async fn password_permit(
        &self,
    ) -> Result<tokio::sync::OwnedSemaphorePermit, PasswordWorkError> {
        Ok(tokio::time::timeout(
            Duration::from_micros(ARGON2_ACQUIRE_TIMEOUT_MICROS),
            self.argon2_slots.clone().acquire_owned(),
        )
        .await
        .map_err(PasswordWorkError::Capacity)?
        .expect("invariant: password verification semaphore remains open"))
    }

    async fn verify_password(
        &self,
        password: &str,
        encoded: &str,
    ) -> Result<bool, PasswordWorkError> {
        let permit = self.password_permit().await?;
        let password = password.to_owned();
        let encoded = encoded.to_owned();
        tokio::task::spawn_blocking(move || {
            let _permit = permit;
            crate::admin_auth::verify_password(&password, &encoded)
        })
        .await
        .map_err(PasswordWorkError::Worker)
    }

    async fn hash_password(&self, password: &str) -> Result<String, PasswordWorkError> {
        let password = crate::admin_auth::Password::new(password)?;
        let permit = self.password_permit().await?;
        tokio::task::spawn_blocking(move || {
            let result = password.hash();
            drop(permit);
            result
        })
        .await
        .map_err(PasswordWorkError::Worker)?
        .map_err(PasswordWorkError::Hashing)
    }

    /// # Errors
    /// Admission, credential verification, session creation, or its storage transaction fails.
    /// # Panics
    /// The shared password work semaphore was unexpectedly closed.
    pub async fn login(
        &self,
        username_candidate: &str,
        password: &str,
        context: &LoginContext,
    ) -> Result<AuthenticatedSession, ServiceError<Store::StoreError>> {
        context.validate()?;
        let state = self
            .store
            .authentication_state()
            .await
            .map_err(|error| match error {
                AuthenticationStateError::Unavailable => ServiceError::AuthenticationBusy,
                AuthenticationStateError::Store(source) => ServiceError::Store(source),
                AuthenticationStateError::LoginAttemptsExceeded {
                    retry_after_seconds,
                } => ServiceError::LoginAttemptsExceeded {
                    retry_after_seconds,
                },
            })?;
        state.admit_login_attempt().map_err(|error| match error {
            AuthenticationStateError::Unavailable => ServiceError::AuthenticationBusy,
            AuthenticationStateError::Store(impossible) => match impossible {},
            AuthenticationStateError::LoginAttemptsExceeded {
                retry_after_seconds,
            } => ServiceError::LoginAttemptsExceeded {
                retry_after_seconds,
            },
        })?;
        let normalized =
            crate::admin_auth::normalize_administrator_username(username_candidate).ok();
        let administrator = match normalized.as_deref() {
            Some(username) => self
                .store
                .administrator_by_username(username)
                .await
                .map_err(ServiceError::Store)?,
            None => None,
        };
        let encoded = administrator
            .as_ref()
            .map_or(DUMMY_PASSWORD_HASH, |value| value.password_hash.as_str());
        let password_matches = self.verify_password(password, encoded).await?;
        let Some(administrator) = administrator.filter(|value| value.active && password_matches)
        else {
            return Err(ServiceError::InvalidCredentials);
        };

        let session_token = crate::admin_auth::random_token()?;
        let csrf_token = crate::admin_auth::derive_csrf_token(&session_token)?;
        let idle_expires_at_micros = context
            .now_micros
            .checked_add(SESSION_IDLE_MICROS)
            .ok_or(Error::InvalidTimestamp)?;
        let absolute_expires_at_micros = context
            .now_micros
            .checked_add(SESSION_ABSOLUTE_MICROS)
            .ok_or(Error::InvalidTimestamp)?;
        let session = SessionRecord {
            session_id: Identifier::generate()?,
            administrator_id: administrator.administrator_id.clone(),
            token_hash: crate::admin_auth::token_hash(&session_token),
            csrf_hash: crate::admin_auth::token_hash(&csrf_token),
            administrator_session_version: administrator.session_version,
            created_at_micros: context.now_micros,
            last_seen_at_micros: context.now_micros,
            idle_expires_at_micros,
            absolute_expires_at_micros,
            revoked_at_micros: None,
        };
        session.validate()?;
        self.store
            .commit_login_success(LoginSuccess {
                session,
                session_created_event: security_event(
                    SecurityAction::SessionCreated,
                    &administrator,
                    context,
                )?,
                login_succeeded_event: security_event(
                    SecurityAction::LoginSucceeded,
                    &administrator,
                    context,
                )?,
            })
            .await
            .map_err(ServiceError::Store)?;
        Ok(AuthenticatedSession {
            administrator: crate::contracts::AdministratorSession::new(
                administrator.administrator_id.as_str(),
                administrator.username,
                &csrf_token,
            )
            .map_err(ServiceError::Contract)?,
            session_token,
        })
    }

    pub(crate) async fn restore_session(
        &self,
        session_token: &str,
        now_micros: u64,
    ) -> Result<AuthenticatedSession, ServiceError<Store::StoreError>> {
        let identity = self.authenticate_session(session_token, now_micros).await?;
        let csrf_token = crate::admin_auth::derive_csrf_token(session_token)?;
        Ok(AuthenticatedSession {
            administrator: crate::contracts::AdministratorSession::new(
                identity.administrator_id.as_str(),
                identity.username,
                &csrf_token,
            )
            .map_err(ServiceError::Contract)?,
            session_token: session_token.to_owned(),
        })
    }

    async fn active_session(
        &self,
        session_token: &str,
        now_micros: u64,
    ) -> Result<SessionAndAdministrator, ServiceError<Store::StoreError>> {
        let found = self
            .store
            .session_by_token_hash(crate::admin_auth::token_hash(session_token))
            .await
            .map_err(ServiceError::Store)?
            .ok_or(ServiceError::InvalidSession)?;
        if found.session.status(&found.administrator, now_micros) != SessionStatus::Active
            || !crate::admin_auth::token_matches_hash(
                &crate::admin_auth::derive_csrf_token(session_token)?,
                &found.session.csrf_hash,
            )
        {
            return Err(ServiceError::InvalidSession);
        }
        Ok(found)
    }

    /// # Errors
    /// The token or session is invalid, its administrator is ineligible, or the store fails.
    pub async fn authenticate_session(
        &self,
        session_token: &str,
        now_micros: u64,
    ) -> Result<AuthenticatedIdentity, ServiceError<Store::StoreError>> {
        if !crate::admin_auth::is_token_shape(session_token) {
            return Err(ServiceError::InvalidSession);
        }
        require_persistable_time(now_micros)?;
        let mut found = self.active_session(session_token, now_micros).await?;
        if found.session.should_write_last_seen(now_micros) {
            let idle_expires = now_micros
                .checked_add(SESSION_IDLE_MICROS)
                .ok_or(Error::InvalidTimestamp)?
                .min(found.session.absolute_expires_at_micros);
            let updated = self
                .store
                .touch_session(
                    &found.session.session_id,
                    found.session.csrf_hash,
                    now_micros,
                    idle_expires,
                )
                .await
                .map_err(ServiceError::Store)?;
            if !updated {
                // Recheck the current session after an activity update race instead of
                // treating a failed activity write as proof of logout.
                found = self.active_session(session_token, now_micros).await?;
            }
        }
        Ok(AuthenticatedIdentity {
            administrator_id: found.administrator.administrator_id,
            username: found.administrator.username,
            session_id: found.session.session_id,
            csrf_hash: found.session.csrf_hash,
        })
    }

    /// # Errors
    /// The session is invalid or inactive, or revocation cannot be persisted.
    pub async fn logout(
        &self,
        session_token: &str,
        now_micros: u64,
        request_id: Option<RequestId>,
    ) -> Result<(), ServiceError<Store::StoreError>> {
        if !crate::admin_auth::is_token_shape(session_token) {
            return Err(ServiceError::InvalidSession);
        }
        require_persistable_time(now_micros)?;
        let found = self.active_session(session_token, now_micros).await?;
        self.store
            .revoke_session(
                &found.session.session_id,
                now_micros,
                SecurityAuditEvent {
                    event_id: Identifier::generate()?,
                    action: SecurityAction::SessionRevoked,
                    outcome: AuditOutcome::Success,
                    actor_administrator_id: Some(found.administrator.administrator_id),
                    subject_digest: Some(crate::admin_auth::token_hash(
                        &found.administrator.username,
                    )),
                    request_id,
                    detail_json: "{}".into(),
                    occurred_at_micros: now_micros,
                },
            )
            .await
            .map_err(ServiceError::Store)
    }

    /// # Errors
    /// The session is invalid, its CSRF token does not match, or the store fails.
    pub async fn require_csrf(
        &self,
        session_token: &str,
        csrf_header_values: &[Vec<u8>],
        now_micros: u64,
    ) -> Result<(), ServiceError<Store::StoreError>> {
        if !crate::admin_auth::is_token_shape(session_token) {
            return Err(ServiceError::InvalidSession);
        }
        let found = self.active_session(session_token, now_micros).await?;
        crate::admin_auth::require_csrf_token_matches_hash(
            csrf_header_values,
            &found.session.csrf_hash,
        )
        .map_err(ServiceError::Authentication)
    }
}

const DUMMY_PASSWORD_HASH: &str = "$argon2id$v=19$m=19456,t=2,p=1$MDEyMzQ1Njc4OWFiY2RlZg$5ZQ3RjSgS3eazD2qv8ZO2Cm50ONQ2RplT/MMLbScSMU";

#[derive(Debug, Error)]
pub enum PasswordWorkError {
    #[error("password is invalid")]
    Invalid(#[from] crate::admin_auth::Error),
    #[error("password hashing failed")]
    Hashing(#[source] crate::admin_auth::Error),
    #[error("password work capacity is temporarily exhausted")]
    Capacity(#[source] tokio::time::error::Elapsed),
    #[error("password worker exited unexpectedly")]
    Worker(#[source] tokio::task::JoinError),
}

fn security_event(
    action: SecurityAction,
    administrator: &AdministratorRecord,
    context: &LoginContext,
) -> Result<SecurityAuditEvent, Error> {
    Ok(SecurityAuditEvent {
        event_id: Identifier::generate()?,
        action,
        outcome: AuditOutcome::Success,
        actor_administrator_id: Some(administrator.administrator_id.clone()),
        subject_digest: Some(crate::admin_auth::token_hash(&administrator.username)),
        request_id: context.request_id.clone(),
        detail_json: "{}".into(),
        occurred_at_micros: context.now_micros,
    })
}

#[derive(Debug, Error)]
pub enum ServiceError<StoreError>
where
    StoreError: std::error::Error + Send + Sync + 'static,
{
    #[error("administrator credentials are invalid")]
    InvalidCredentials,
    #[error("administrator login attempts exceeded; retry after {retry_after_seconds} seconds")]
    LoginAttemptsExceeded { retry_after_seconds: u64 },
    #[error("password verification capacity is temporarily exhausted")]
    AuthenticationBusy,
    #[error(transparent)]
    PasswordWork(#[from] PasswordWorkError),
    #[error("administrator session is invalid or expired")]
    InvalidSession,
    #[error(transparent)]
    Policy(#[from] Error),
    #[error("administrator store failed: {0}")]
    Store(#[source] StoreError),
    #[error("administrator response contract failed: {0}")]
    Contract(#[source] crate::contracts::ValidationError),
    #[error("authentication primitive failed: {0}")]
    Authentication(#[from] crate::admin_auth::Error),
}

fn require_persistable_time(value: u64) -> Result<(), Error> {
    if i64::try_from(value).is_ok() {
        Ok(())
    } else {
        Err(Error::InvalidTimestamp)
    }
}

#[derive(Debug, Error)]
pub enum Error {
    #[error("identifier must be 1 to 64 visible non-whitespace ASCII bytes")]
    InvalidIdentifier,
    #[error("product ID is not canonical")]
    InvalidProductId,
    #[error("session token is not one canonical xcss token")]
    InvalidSessionToken,
    #[error("timestamp does not fit the persisted signed 64-bit representation")]
    InvalidTimestamp,
    #[error("administrator record violates current policy")]
    InvalidAdministratorRecord,
    #[error("session record violates current policy")]
    InvalidSessionRecord,
    #[error("security audit event violates current policy")]
    InvalidAuditEvent,
    #[error("security audit details are not valid JSON")]
    AuditJson(#[source] serde_json::Error),
    #[error(transparent)]
    Authentication(#[from] crate::admin_auth::Error),
}

#[path = "../../../../test/application/unit/admin_core/tests.rs"]
#[cfg(test)]
mod tests;
