//! Serve validated media with immutable caching and HTTP range handling.
use axum::{
    body::Body,
    extract::Request,
    http::{HeaderMap, HeaderValue, Method, StatusCode, header},
    middleware::Next,
    response::Response,
};

pub(crate) async fn serve_response(mut request: Request, next: Next) -> Response {
    if request.method() == Method::HEAD {
        request.headers_mut().remove(header::RANGE);
    }
    let (request, retry) = if request.method() == Method::GET
        && let Some(suffix) = normalize_requested_suffix(request.headers_mut())
    {
        let (parts, body) = request.into_parts();
        let retry = Request::from_parts(parts.clone(), Body::empty());
        (
            Request::from_parts(parts, body),
            Some((suffix, retry, next.clone())),
        )
    } else {
        (request, None)
    };
    let mut response = next.run(request).await;
    let size = response
        .headers()
        .get(header::CONTENT_RANGE)
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.rsplit_once('/'))
        .and_then(|(_, size)| size.parse::<u64>().ok());
    match (response.status(), size) {
        (StatusCode::PARTIAL_CONTENT, Some(0)) => {
            *response.status_mut() = StatusCode::RANGE_NOT_SATISFIABLE;
            response
                .headers_mut()
                .insert(header::CONTENT_RANGE, HeaderValue::from_static("bytes */0"));
            *response.body_mut() = Body::empty();
        }
        (StatusCode::RANGE_NOT_SATISFIABLE, Some(size)) if size > 0 => {
            // A suffix longer than the published file selects its entire extent.
            if let Some((suffix, mut retry, next)) = retry
                && suffix > size
            {
                retry
                    .headers_mut()
                    .insert(header::RANGE, HeaderValue::from_static("bytes=0-"));
                response = next.run(retry).await;
            }
        }
        _ => {}
    }
    // A missing file can be published later at the same content-addressed URL.
    let cache_control = match response.status() {
        StatusCode::OK | StatusCode::PARTIAL_CONTENT | StatusCode::NOT_MODIFIED => {
            Some("public, max-age=31536000, immutable")
        }
        StatusCode::NOT_FOUND => Some("no-store"),
        _ => None,
    };
    if let Some(value) = cache_control {
        response
            .headers_mut()
            .insert(header::CACHE_CONTROL, HeaderValue::from_static(value));
    }
    response
}

fn normalize_requested_suffix(headers: &mut HeaderMap) -> Option<u64> {
    let range = headers.get_mut(header::RANGE)?;
    let requested = range.to_str().ok()?.strip_prefix("bytes=-")?;
    let suffix = requested.trim_start_matches('0');
    if !suffix.bytes().all(|byte| byte.is_ascii_digit()) {
        return None;
    }
    let length = suffix.parse().ok()?;
    if suffix.len() != requested.len() {
        // RFC 9110 permits leading zeroes, but ServeDir needs a canonical suffix.
        *range = HeaderValue::try_from(format!("bytes=-{length}"))
            .expect("invariant: a decimal suffix forms a valid range header");
    }
    Some(length)
}

#[cfg(test)]
#[path = "../../../../test/server/unit/media/ranges.rs"]
mod ranges;
