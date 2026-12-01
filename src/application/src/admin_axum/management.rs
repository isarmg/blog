use super::{
    AdapterState, AdministratorStore, HeaderMap, IntoResponse, Method, PasswordWorkError, Request,
    RequestId, Response, Router, State, StatusCode, Uri, authenticate_with_token, body, error,
    no_store, now_micros, post, request_id, session_cookie,
};
use crate::admin_core::{AdministratorManagementContext, ManagementError};
use crate::contracts::AdministratorAccountRequest;

pub(super) fn account_routes<Store: AdministratorStore + 'static>(
    router: Router<AdapterState<Store>>,
) -> Router<AdapterState<Store>> {
    router.route(crate::contracts::ADMIN_ACCOUNT_PATH, post(account::<Store>))
}

async fn account<Store: AdministratorStore + 'static>(
    State(state): State<AdapterState<Store>>,
    request: Request,
) -> Response {
    let context = match authorize(&state, request.headers(), request.uri(), request.method()).await
    {
        Ok(value) => value,
        Err(response) => return *response,
    };
    let id = context.request_id.as_ref();
    let input: AdministratorAccountRequest = match state
        .body_admission
        .read_json(request, body::Scope::Management, id)
        .await
    {
        Ok(value) => value,
        Err(response) => return *response,
    };
    match state
        .service
        .update_own_account(
            &context,
            &input.username,
            &input.current_password,
            input.new_password.as_deref(),
        )
        .await
    {
        Ok(()) => no_store(StatusCode::NO_CONTENT.into_response()),
        Err(failure) => management_error(&failure, id),
    }
}

async fn authorize<Store: AdministratorStore + 'static>(
    state: &AdapterState<Store>,
    headers: &HeaderMap,
    uri: &Uri,
    method: &Method,
) -> Result<AdministratorManagementContext, Box<Response>> {
    let id = request_id(headers)?;
    let token = session_cookie(headers, &state.cookie_name, id.as_ref())?;
    let identity = authenticate_with_token(
        &state.service,
        headers,
        uri,
        method,
        state.mode,
        token,
        id.as_ref(),
    )
    .await?;
    Ok(AdministratorManagementContext {
        identity,
        request_id: id,
        now_micros: now_micros()?,
    })
}

fn invalid(id: Option<&RequestId>) -> Response {
    error(StatusCode::BAD_REQUEST, "admin.invalid_request", false, id)
}

fn management_error<E: std::error::Error + Send + Sync + 'static>(
    failure: &ManagementError<E>,
    id: Option<&RequestId>,
) -> Response {
    let (status, code, retryable) = match failure {
        ManagementError::Unauthorized => (StatusCode::UNAUTHORIZED, "auth.session_required", false),
        ManagementError::Conflict => (StatusCode::CONFLICT, "admin.conflict", false),
        ManagementError::InvalidInput
        | ManagementError::Policy(_)
        | ManagementError::Authentication(_)
        | ManagementError::PasswordWork(PasswordWorkError::Invalid(_)) => return invalid(id),
        ManagementError::InvalidCurrentPassword => (
            StatusCode::FORBIDDEN,
            "admin.current_password_invalid",
            false,
        ),
        ManagementError::PasswordWork(
            PasswordWorkError::Capacity(_) | PasswordWorkError::Worker(_),
        ) => (
            StatusCode::SERVICE_UNAVAILABLE,
            "auth.capacity_unavailable",
            true,
        ),
        ManagementError::Store(_)
        | ManagementError::PasswordWork(PasswordWorkError::Hashing(_)) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            "platform.internal",
            false,
        ),
    };
    error(status, code, retryable, id)
}
