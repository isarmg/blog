//! Validated account, session, and audit records shared with storage adapters.
use super::{
    AUDIT_DETAILS_MAX_BYTES, DIGEST_BYTES, Error, IDENTIFIER_MAX_BYTES,
    SESSION_LAST_SEEN_WRITE_INTERVAL_MICROS, require_persistable_time,
};
use crate::{
    admin_auth::{require_canonical_administrator_username, require_current_password_hash},
    error::RequestId,
};
use std::fmt;

#[derive(Clone, Debug, Eq, Hash, PartialEq)]
pub struct Identifier(String);

impl Identifier {
    /// Generate an identifier from the current fixed-length random-token format.
    ///
    /// # Errors
    /// Returns the operating-system randomness failure when entropy is unavailable.
    pub fn generate() -> Result<Self, crate::admin_auth::Error> {
        crate::admin_auth::random_token().map(Self)
    }

    /// # Errors
    /// The identifier is empty, too long, or contains an unsupported byte.
    pub fn new(value: impl Into<String>) -> Result<Self, Error> {
        let value = value.into();
        if value.is_empty()
            || value.len() > IDENTIFIER_MAX_BYTES
            || !value.is_ascii()
            || value
                .bytes()
                .any(|byte| byte.is_ascii_control() || byte.is_ascii_whitespace())
        {
            return Err(Error::InvalidIdentifier);
        }
        Ok(Self(value))
    }

    #[must_use]
    pub fn as_str(&self) -> &str {
        &self.0
    }
}

impl fmt::Display for Identifier {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str(&self.0)
    }
}

#[derive(Clone, Eq, PartialEq)]
pub struct AdministratorRecord {
    pub administrator_id: Identifier,
    pub username: String,
    pub password_hash: String,
    pub active: bool,
    pub session_version: u64,
    pub created_at_micros: u64,
    pub updated_at_micros: u64,
    pub last_login_at_micros: Option<u64>,
}

impl fmt::Debug for AdministratorRecord {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter
            .debug_struct("AdministratorRecord")
            .field("administrator_id", &self.administrator_id)
            .field("username", &self.username)
            .field("active", &self.active)
            .field("password_hash", &"[REDACTED]")
            .finish_non_exhaustive()
    }
}

impl AdministratorRecord {
    /// # Errors
    /// The stored account violates the username, password-hash, version, or timestamp contract.
    pub fn validate(&self) -> Result<(), Error> {
        require_canonical_administrator_username(&self.username)?;
        require_current_password_hash(&self.password_hash)?;
        require_persistable_time(self.created_at_micros)?;
        require_persistable_time(self.updated_at_micros)?;
        if self.session_version == 0
            || self.updated_at_micros < self.created_at_micros
            || self
                .last_login_at_micros
                .is_some_and(|value| value > i64::MAX as u64)
        {
            return Err(Error::InvalidAdministratorRecord);
        }
        Ok(())
    }
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct SessionRecord {
    pub session_id: Identifier,
    pub administrator_id: Identifier,
    pub token_hash: [u8; DIGEST_BYTES],
    pub csrf_hash: [u8; DIGEST_BYTES],
    pub administrator_session_version: u64,
    pub created_at_micros: u64,
    pub last_seen_at_micros: u64,
    pub idle_expires_at_micros: u64,
    pub absolute_expires_at_micros: u64,
    pub revoked_at_micros: Option<u64>,
}

impl SessionRecord {
    /// # Errors
    /// The session's version or timestamps do not satisfy the storage contract.
    pub fn validate(&self) -> Result<(), Error> {
        for value in [
            self.created_at_micros,
            self.last_seen_at_micros,
            self.idle_expires_at_micros,
            self.absolute_expires_at_micros,
        ] {
            require_persistable_time(value)?;
        }
        if self.administrator_session_version == 0
            || self.last_seen_at_micros < self.created_at_micros
            || self.idle_expires_at_micros <= self.created_at_micros
            || self.absolute_expires_at_micros < self.idle_expires_at_micros
            || self
                .revoked_at_micros
                .is_some_and(|value| value > i64::MAX as u64)
        {
            return Err(Error::InvalidSessionRecord);
        }
        Ok(())
    }

    #[must_use]
    pub fn status(&self, administrator: &AdministratorRecord, now_micros: u64) -> SessionStatus {
        if self.revoked_at_micros.is_some() {
            SessionStatus::Revoked
        } else if !administrator.active {
            SessionStatus::AdministratorInactive
        } else if self.administrator_session_version != administrator.session_version {
            SessionStatus::AdministratorVersionChanged
        } else if now_micros >= self.absolute_expires_at_micros {
            SessionStatus::AbsoluteExpired
        } else if now_micros >= self.idle_expires_at_micros {
            SessionStatus::IdleExpired
        } else {
            SessionStatus::Active
        }
    }

    pub(crate) fn should_write_last_seen(&self, now_micros: u64) -> bool {
        now_micros.saturating_sub(self.last_seen_at_micros)
            >= SESSION_LAST_SEEN_WRITE_INTERVAL_MICROS
    }
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum SessionStatus {
    Active,
    Revoked,
    AdministratorInactive,
    AdministratorVersionChanged,
    IdleExpired,
    AbsoluteExpired,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum AuditOutcome {
    Success,
    Failure,
}

impl AuditOutcome {
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Success => "success",
            Self::Failure => "failure",
        }
    }
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum SecurityAction {
    AdministratorCreated,
    AdministratorDisabled,
    AdministratorPasswordChanged,
    AdministratorAccountUpdated,
    AdministratorSessionsRevoked,
    SessionCreated,
    SessionRevoked,
    LoginSucceeded,
}

impl SecurityAction {
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::AdministratorCreated => "administrator.created",
            Self::AdministratorDisabled => "administrator.disabled",
            Self::AdministratorAccountUpdated => "administrator.account_updated",
            Self::AdministratorPasswordChanged => "administrator.password_changed",
            Self::AdministratorSessionsRevoked => "administrator.sessions_revoked",
            Self::SessionCreated => "session.created",
            Self::SessionRevoked => "session.revoked",
            Self::LoginSucceeded => "login.succeeded",
        }
    }
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct SecurityAuditEvent {
    pub event_id: Identifier,
    pub action: SecurityAction,
    pub outcome: AuditOutcome,
    pub actor_administrator_id: Option<Identifier>,
    pub subject_digest: Option<[u8; DIGEST_BYTES]>,
    pub request_id: Option<RequestId>,
    pub detail_json: String,
    pub occurred_at_micros: u64,
}

impl SecurityAuditEvent {
    /// # Errors
    /// Audit metadata or its bounded JSON detail is invalid.
    pub fn validate(&self) -> Result<(), Error> {
        require_persistable_time(self.occurred_at_micros)?;
        if self.detail_json.len() > AUDIT_DETAILS_MAX_BYTES {
            return Err(Error::InvalidAuditEvent);
        }
        let detail: serde_json::Value =
            serde_json::from_str(&self.detail_json).map_err(Error::AuditJson)?;
        if !detail.is_object() {
            return Err(Error::InvalidAuditEvent);
        }
        Ok(())
    }
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct LoginSuccess {
    pub session: SessionRecord,
    pub session_created_event: SecurityAuditEvent,
    pub login_succeeded_event: SecurityAuditEvent,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct SessionAndAdministrator {
    pub session: SessionRecord,
    pub administrator: AdministratorRecord,
}
