use super::*;
use axum::response::IntoResponse;
use std::error::Error as _;

#[tokio::test]
async fn media_parse_failures_retain_sources_without_echoing_values() {
    let json_error = serde_json::from_str::<Vec<String>>(r#"["private-cover",false]"#).unwrap_err();
    let url_error = url::Url::parse("http://[private-host]").unwrap_err();
    let errors = [
        AppError::MediaCovers(json_error),
        AppError::MediaUrl(url_error),
    ];
    for error in errors {
        assert!(error.source().is_some());
        let response = error.into_response();
        assert_eq!(response.status(), StatusCode::BAD_REQUEST);
        let bytes = axum::body::to_bytes(response.into_body(), 4096)
            .await
            .unwrap();
        let value: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
        assert_eq!(value["code"], "bad_request");
        assert!(
            !String::from_utf8(bytes.to_vec())
                .unwrap()
                .contains("private")
        );
    }
}

#[tokio::test]
async fn database_failures_retain_the_source_and_return_a_safe_response() {
    let error = AppError::from(sqlx::Error::Io(std::io::Error::other(
        "private-database-detail",
    )));
    assert!(matches!(
        error.source().unwrap().downcast_ref::<sqlx::Error>(),
        Some(sqlx::Error::Io(_))
    ));
    let response = error.into_response();
    assert_eq!(response.status(), StatusCode::INTERNAL_SERVER_ERROR);
    assert_eq!(
        response.headers()[axum::http::header::CACHE_CONTROL],
        "no-store, private, max-age=0"
    );
    let bytes = axum::body::to_bytes(response.into_body(), 4096)
        .await
        .unwrap();
    let envelope: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
    assert_eq!(envelope["code"], "internal_error");
    assert_eq!(envelope["message"], "数据库操作失败");
    assert!(
        !String::from_utf8(bytes.to_vec())
            .unwrap()
            .contains("private-database-detail")
    );
}

#[tokio::test]
async fn failed_workers_keep_the_join_error_without_exposing_panic_details() {
    let source = tokio::spawn(async { panic!("private-worker-detail") })
        .await
        .unwrap_err();
    let error = AppError::Task {
        message: "媒体保存失败",
        source,
    };
    assert!(
        error
            .source()
            .unwrap()
            .downcast_ref::<tokio::task::JoinError>()
            .unwrap()
            .is_panic()
    );
    let response = error.into_response();
    assert_eq!(response.status(), StatusCode::INTERNAL_SERVER_ERROR);
    let bytes = axum::body::to_bytes(response.into_body(), 4096)
        .await
        .unwrap();
    let envelope: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
    assert_eq!(envelope["message"], "媒体保存失败");
    assert!(
        !String::from_utf8(bytes.to_vec())
            .unwrap()
            .contains("private-worker-detail")
    );
}

#[tokio::test]
async fn database_readiness_reports_closed_pool_without_exposing_a_diagnostic() {
    use axum::http::{Method, header};
    use tower::ServiceExt as _;

    let (_fixture, app, pool) = crate::tests::setup().await;
    for (status, body) in [
        (StatusCode::OK, r#"{"ready":true}"#),
        (StatusCode::SERVICE_UNAVAILABLE, r#"{"ready":false}"#),
    ] {
        if status == StatusCode::SERVICE_UNAVAILABLE {
            pool.close().await;
        }
        for method in [Method::GET, Method::HEAD] {
            let expected_body = if method == Method::HEAD { "" } else { body };
            let probe = Request::builder()
                .method(method)
                .uri("/readyz")
                .body(axum::body::Body::empty())
                .unwrap();
            let response = app.clone().oneshot(probe).await.unwrap();
            assert_eq!(response.status(), status);
            assert_eq!(response.headers()[header::CACHE_CONTROL], "no-store");
            assert_eq!(response.headers()[header::CONTENT_TYPE], "application/json");
            assert_eq!(
                response.headers()[header::CONTENT_LENGTH],
                body.len().to_string()
            );
            let bytes = axum::body::to_bytes(response.into_body(), 4096)
                .await
                .unwrap();
            assert_eq!(bytes.as_ref(), expected_body.as_bytes());
        }
    }
}

#[tokio::test]
async fn database_health_checks_the_pool_after_a_successful_probe() {
    use axum::{
        body::{Body, to_bytes},
        http::{Method, header},
    };
    use tower::ServiceExt as _;

    let (_fixture, app, pool) = crate::tests::setup().await;
    let path = "/api/v1/health";
    let expected = serde_json::to_vec(&serde_json::json!({
        "status":"ready",
        "application": crate::PRODUCT_ID,
        "schema_identity": crate::schema::current_identity(),
    }))
    .unwrap();
    for method in [Method::GET, Method::HEAD, Method::GET] {
        let expected_body = if method == Method::HEAD {
            &[]
        } else {
            expected.as_slice()
        };
        let request = Request::builder()
            .method(method)
            .uri(path)
            .body(Body::empty())
            .unwrap();
        let response = app.clone().oneshot(request).await.unwrap();
        assert_eq!(response.status(), StatusCode::OK);
        assert_eq!(response.headers()[header::CACHE_CONTROL], "no-store");
        assert_eq!(response.headers()[header::CONTENT_TYPE], "application/json");
        assert_eq!(
            response.headers()[header::CONTENT_LENGTH],
            expected.len().to_string()
        );
        assert_eq!(
            to_bytes(response.into_body(), 4096).await.unwrap(),
            expected_body
        );
    }

    pool.close().await;
    let request = Request::get(path)
        .header("x-request-id", "database-health-check")
        .body(Body::empty())
        .unwrap();
    let response = app.oneshot(request).await.unwrap();
    assert_eq!(response.status(), StatusCode::SERVICE_UNAVAILABLE);
    assert_eq!(response.headers()[header::CONTENT_TYPE], "application/json");
    assert_eq!(response.headers()[header::CACHE_CONTROL], "no-store");
    let bytes = to_bytes(response.into_body(), 4096).await.unwrap();
    let error: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
    assert_eq!(error["code"], "service_unavailable");
    assert_eq!(error["message"], "数据库暂时不可用");
    assert_eq!(error["request_id"], "database-health-check");
}
