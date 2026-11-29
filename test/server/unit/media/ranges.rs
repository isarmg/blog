//! Exercise byte ranges through the media response middleware and file service.

use axum::{
    Router,
    body::{Body, to_bytes},
    http::{HeaderMap, HeaderValue, Method, Request, StatusCode, header},
    middleware::from_fn,
};
use std::path::Path;
use tower::ServiceExt;
use tower_http::services::ServeFile;

fn media_file(path: &Path) -> Router {
    Router::new()
        .fallback_service(ServeFile::new(path))
        .layer(from_fn(super::serve_response))
}

#[tokio::test]
async fn empty_media_never_advertises_a_nonexistent_byte() {
    let directory = tempfile::tempdir().unwrap();
    let path = directory.path().join("empty.bin");
    tokio::fs::write(&path, []).await.unwrap();

    for method in [Method::GET, Method::HEAD] {
        for range in ["bytes=0-0", "bytes=0-", "bytes=-1"] {
            let response = media_file(&path)
                .oneshot(
                    Request::builder()
                        .method(method.clone())
                        .header(header::RANGE, range)
                        .body(Body::empty())
                        .unwrap(),
                )
                .await
                .unwrap();
            if method == Method::GET {
                assert_eq!(response.status(), StatusCode::RANGE_NOT_SATISFIABLE);
                assert_eq!(response.headers()[header::CONTENT_RANGE], "bytes */0");
            } else {
                assert_eq!(response.status(), StatusCode::OK);
                assert!(!response.headers().contains_key(header::CONTENT_RANGE));
                assert_eq!(response.headers()[header::CONTENT_LENGTH], "0");
            }
        }
    }

    let response = media_file(&path)
        .oneshot(Request::new(Body::empty()))
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(response.headers()[header::CONTENT_LENGTH], "0");
}

#[tokio::test]
async fn oversized_suffix_serves_the_entire_media_representation() {
    let directory = tempfile::tempdir().unwrap();
    let path = directory.path().join("media.bin");
    let data = b"small media fixture";
    tokio::fs::write(&path, data).await.unwrap();

    for method in [Method::GET, Method::HEAD] {
        let response = media_file(&path)
            .oneshot(
                Request::builder()
                    .method(method.clone())
                    .header(header::RANGE, "bytes=-18446744073709551615")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        if method == Method::GET {
            assert_eq!(response.status(), StatusCode::PARTIAL_CONTENT);
            assert_eq!(
                response.headers()[header::CONTENT_RANGE],
                format!("bytes 0-{}/{}", data.len() - 1, data.len())
            );
        } else {
            assert_eq!(response.status(), StatusCode::OK);
            assert!(!response.headers().contains_key(header::CONTENT_RANGE));
        }
        assert_eq!(
            response.headers()[header::CONTENT_LENGTH],
            data.len().to_string()
        );
        let body = to_bytes(Body::new(response.into_body()), 1024)
            .await
            .unwrap();
        if method == Method::GET {
            assert_eq!(body.as_ref(), data);
        } else {
            assert!(body.is_empty());
        }
    }
}

#[tokio::test]
async fn padded_positive_suffix_matches_the_equivalent_canonical_media_range() {
    let directory = tempfile::tempdir().unwrap();
    let path = directory.path().join("padded.bin");
    let data = b"small media fixture";
    tokio::fs::write(&path, data).await.unwrap();

    for (padded, canonical, expected_start) in [
        ("bytes=-00005", "bytes=-5", data.len() - 5),
        ("bytes=-00025", "bytes=-25", 0),
    ] {
        for value in [canonical, padded] {
            let response = media_file(&path)
                .oneshot(
                    Request::builder()
                        .method(Method::GET)
                        .header(header::RANGE, value)
                        .body(Body::empty())
                        .unwrap(),
                )
                .await
                .unwrap();
            assert_eq!(response.status(), StatusCode::PARTIAL_CONTENT, "{value}");
            assert_eq!(
                response.headers()[header::CONTENT_RANGE],
                format!("bytes {expected_start}-{}/{}", data.len() - 1, data.len())
            );
            assert_eq!(
                response.headers()[header::CONTENT_LENGTH],
                (data.len() - expected_start).to_string()
            );
            assert_eq!(
                response.headers()[header::CACHE_CONTROL],
                "public, max-age=31536000, immutable"
            );
            let body = to_bytes(response.into_body(), 1024).await.unwrap();
            assert_eq!(body.as_ref(), &data[expected_start..]);
        }
    }
}

#[test]
fn normalization_preserves_additional_and_invalid_range_values() {
    for (original, expected, length) in [
        ("bytes=-00005", "bytes=-5", Some(5)),
        ("bytes=-00000", "bytes=-00000", None),
        ("bytes=-000+5", "bytes=-000+5", None),
        ("bytes=-00005,0-1", "bytes=-00005,0-1", None),
        ("bytes=00005-", "bytes=00005-", None),
        (
            "bytes=-00018446744073709551616",
            "bytes=-00018446744073709551616",
            None,
        ),
    ] {
        let mut headers = HeaderMap::new();
        headers.append(header::RANGE, HeaderValue::from_static(original));
        headers.append(header::RANGE, HeaderValue::from_static("bytes=0-1"));
        assert_eq!(super::normalize_requested_suffix(&mut headers), length);
        let mut ranges = headers.get_all(header::RANGE).iter();
        assert_eq!(ranges.next().unwrap(), expected);
        assert_eq!(ranges.next().unwrap(), "bytes=0-1");
        assert!(ranges.next().is_none());
    }
}

#[tokio::test]
async fn head_ignores_invalid_and_partial_ranges() {
    let directory = tempfile::tempdir().unwrap();
    let path = directory.path().join("media.bin");
    tokio::fs::write(&path, b"fixture").await.unwrap();

    for range in [
        "bytes=0-1",
        "bytes=999-",
        "invalid",
        "bytes=0-1,3-4",
        "bytes=-00005",
    ] {
        let response = media_file(&path)
            .oneshot(
                Request::builder()
                    .method(Method::HEAD)
                    .header(header::RANGE, range)
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::OK);
        assert_eq!(response.headers()[header::CONTENT_LENGTH], "7");
        assert!(!response.headers().contains_key(header::CONTENT_RANGE));
        let body = to_bytes(Body::new(response.into_body()), 1024)
            .await
            .unwrap();
        assert!(body.is_empty());
    }
}
