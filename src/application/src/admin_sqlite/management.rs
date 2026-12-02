use super::{
    AuthorizedWriteError, Error, Identifier, SecurityAction, SecurityAuditEvent,
    SqliteAdministratorStore, begin_authorized_write, insert_audit, revoke_administrator_sessions,
    to_i64,
};
use crate::admin_core::{
    AdministratorManagementContext, AdministratorMutation, AuditOutcome, DIGEST_BYTES,
    ManagementError,
};

type Failure = ManagementError<Error>;

fn storage_error(error: sqlx::Error) -> Failure {
    if error
        .as_database_error()
        .is_some_and(sqlx::error::DatabaseError::is_unique_violation)
    {
        ManagementError::Conflict
    } else {
        ManagementError::Store(Error::Sqlx(error))
    }
}

pub(super) async fn execute(
    store: &SqliteAdministratorStore,
    context: &AdministratorManagementContext,
    mutation: AdministratorMutation,
) -> Result<(), Failure> {
    context.validate()?;
    let (mut transaction, now) =
        begin_authorized_write(&store.pool, &context.identity, context.now_micros)
            .await
            .map_err(|error| match error {
                AuthorizedWriteError::Begin(source) => storage_error(source),
                AuthorizedWriteError::Clock(source) => ManagementError::Store(Error::Clock(source)),
                AuthorizedWriteError::TimestampRange(_) => {
                    ManagementError::Store(Error::IntegerRange)
                }
                AuthorizedWriteError::Check(source) => ManagementError::Store(source),
                AuthorizedWriteError::Unauthorized => ManagementError::Unauthorized,
            })?;
    let timestamp = to_i64(now).map_err(ManagementError::Store)?;

    let AdministratorMutation::UpdateOwnAccount {
        username,
        expected_password_hash,
        password_hash,
    } = mutation;
    crate::admin_auth::require_canonical_administrator_username(&username)?;
    if let Some(hash) = &password_hash {
        crate::admin_auth::require_current_password_hash(hash)?;
    }
    let id = context.identity.administrator_id();
    let changed = sqlx::query("UPDATE _common_administrators SET username=?, password_hash=COALESCE(?, password_hash), session_version=session_version+1, updated_at_micros=? WHERE administrator_id=? AND active=1 AND password_hash=?")
        .bind(&username).bind(password_hash).bind(timestamp).bind(id.as_str()).bind(expected_password_hash)
        .execute(&mut *transaction).await.map_err(storage_error)?.rows_affected();
    if changed != 1 {
        return Err(ManagementError::Unauthorized);
    }
    revoke_administrator_sessions(&mut transaction, id, now)
        .await
        .map_err(ManagementError::Store)?;

    let subject_digest = crate::admin_auth::token_hash(&username);
    for action in [
        SecurityAction::AdministratorAccountUpdated,
        SecurityAction::AdministratorSessionsRevoked,
    ] {
        let event = event(context, subject_digest, action, now)?;
        insert_audit(&mut transaction, &event)
            .await
            .map_err(ManagementError::Store)?;
    }
    transaction.commit().await.map_err(storage_error)
}

fn event(
    context: &AdministratorManagementContext,
    subject_digest: [u8; DIGEST_BYTES],
    action: SecurityAction,
    now: u64,
) -> Result<SecurityAuditEvent, Failure> {
    Ok(SecurityAuditEvent {
        event_id: Identifier::generate()
            .map_err(|error| ManagementError::Store(Error::Authentication(error)))?,
        action,
        outcome: AuditOutcome::Success,
        actor_administrator_id: Some(context.identity.administrator_id().clone()),
        subject_digest: Some(subject_digest),
        request_id: context.request_id.clone(),
        detail_json: "{}".into(),
        occurred_at_micros: now,
    })
}

#[path = "../../../../test/application/unit/admin_sqlite/management/tests.rs"]
#[cfg(test)]
mod tests;
