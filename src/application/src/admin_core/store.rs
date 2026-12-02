//! Storage operations required by the administrator service.
use super::{
    AdministratorManagementContext, AdministratorMutation, AdministratorRecord,
    AuthenticationState, AuthenticationStateError, DIGEST_BYTES, Identifier, LoginSuccess,
    ManagementError, SecurityAuditEvent, SessionAndAdministrator,
};
use std::sync::Arc;

#[async_trait::async_trait]
pub trait AdministratorStore: Send + Sync {
    type StoreError: std::error::Error + Send + Sync + 'static;
    /// Return the installation's shared admission state, including when a
    /// service or pool is recreated. Never derive scope from request input.
    async fn authentication_state(
        &self,
    ) -> Result<Arc<AuthenticationState>, AuthenticationStateError<Self::StoreError>>;
    async fn manage_administrator(
        &self,
        context: &AdministratorManagementContext,
        mutation: AdministratorMutation,
    ) -> Result<(), ManagementError<Self::StoreError>>;
    async fn administrator_count(&self) -> Result<u64, Self::StoreError>;
    async fn administrator_by_username(
        &self,
        username: &str,
    ) -> Result<Option<AdministratorRecord>, Self::StoreError>;
    async fn session_by_token_hash(
        &self,
        token_hash: [u8; DIGEST_BYTES],
    ) -> Result<Option<SessionAndAdministrator>, Self::StoreError>;
    async fn create_administrator(
        &self,
        administrator: AdministratorRecord,
        event: SecurityAuditEvent,
    ) -> Result<(), Self::StoreError>;
    async fn change_password(
        &self,
        administrator_id: &Identifier,
        password_hash: &str,
        now_micros: u64,
        events: [SecurityAuditEvent; 2],
    ) -> Result<(), Self::StoreError>;
    async fn commit_login_success(&self, login: LoginSuccess) -> Result<(), Self::StoreError>;
    async fn touch_session(
        &self,
        session_id: &Identifier,
        expected_csrf_hash: [u8; DIGEST_BYTES],
        now_micros: u64,
        idle_expires_at_micros: u64,
    ) -> Result<bool, Self::StoreError>;
    /// Revoke a session and write its audit event atomically. Return false if
    /// the session disappeared or another request already revoked it.
    async fn revoke_session(
        &self,
        session_id: &Identifier,
        now_micros: u64,
        event: SecurityAuditEvent,
    ) -> Result<bool, Self::StoreError>;
}
