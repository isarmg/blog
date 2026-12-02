use super::*;
use axum::body::Bytes;
use http_body::{Body as HttpBody, Frame};
use std::{
    convert::Infallible,
    pin::Pin,
    sync::atomic::{AtomicUsize, Ordering},
    task::{Context, Poll},
    time::Duration,
};

struct StalledBody {
    prefix: Option<Bytes>,
    polled: Arc<AtomicUsize>,
    dropped: Arc<AtomicUsize>,
    counted: bool,
}

impl HttpBody for StalledBody {
    type Data = Bytes;
    type Error = Infallible;

    fn poll_frame(
        mut self: Pin<&mut Self>,
        _: &mut Context<'_>,
    ) -> Poll<Option<Result<Frame<Bytes>, Infallible>>> {
        if let Some(prefix) = self.prefix.take() {
            return Poll::Ready(Some(Ok(Frame::data(prefix))));
        }
        if !self.counted {
            self.counted = true;
            self.polled.fetch_add(1, Ordering::SeqCst);
        }
        Poll::Pending
    }
}

impl Drop for StalledBody {
    fn drop(&mut self) {
        self.dropped.fetch_add(1, Ordering::SeqCst);
    }
}

fn stalled_body(
    prefix: &'static [u8],
    polled: &Arc<AtomicUsize>,
    dropped: &Arc<AtomicUsize>,
) -> Body {
    Body::new(StalledBody {
        prefix: Some(Bytes::from_static(prefix)),
        polled: polled.clone(),
        dropped: dropped.clone(),
        counted: false,
    })
}

fn stalled_request(
    polled: &Arc<AtomicUsize>,
    dropped: &Arc<AtomicUsize>,
    id: usize,
) -> Request<Body> {
    Request::builder()
        .method("POST")
        .uri("/api/v1/tree-hole/guest")
        .header(header::CONTENT_TYPE, "application/json")
        .header("x-request-id", format!("slow-write-{id}"))
        .body(stalled_body(b"{\"message\":\"SECRET", polled, dropped))
        .unwrap()
}

async fn wait_for_reads(polled: &AtomicUsize, expected: usize) {
    for _ in 0..10_000 {
        if polled.load(Ordering::SeqCst) == expected {
            return;
        }
        tokio::task::yield_now().await;
    }
    panic!("requests did not enter body extraction");
}

#[tokio::test]
async fn stalled_json_bodies_expire_without_writes_and_release_all_public_execution_slots() {
    let (_directory, app, pool) = setup().await;
    let polled = Arc::new(AtomicUsize::new(0));
    let dropped = Arc::new(AtomicUsize::new(0));
    tokio::time::pause();
    let requests: Vec<_> = (0..4)
        .map(|id| tokio::spawn(app.clone().oneshot(stalled_request(&polled, &dropped, id))))
        .collect();
    wait_for_reads(&polled, 4).await;
    let deadline = blog_application::server_cli::http::JSON_BODY_TIMEOUT;
    tokio::time::advance(deadline.checked_sub(Duration::from_millis(1)).unwrap()).await;
    assert!(requests.iter().all(|request| !request.is_finished()));
    tokio::time::advance(Duration::from_millis(1)).await;
    for (id, request) in requests.into_iter().enumerate() {
        let response = tokio::time::timeout(Duration::from_secs(1), request)
            .await
            .expect("body deadline did not release the request")
            .unwrap()
            .unwrap();
        assert_eq!(response.status(), StatusCode::REQUEST_TIMEOUT);
        assert_eq!(response.headers()[header::CONNECTION], "close");
        assert_eq!(
            response.headers()["x-request-id"],
            format!("slow-write-{id}")
        );
        let error = body_json(response).await;
        assert_eq!(error["code"], "request_timeout");
        assert_eq!(error["details"]["reason"], "BODY_TIMEOUT");
        assert_eq!(error["retryable"], true);
        assert!(!error.to_string().contains("SECRET"));
    }
    assert_eq!(dropped.load(Ordering::SeqCst), 4);
    tokio::time::resume();
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT COUNT(*) FROM tree_hole")
            .fetch_one(&pool)
            .await
            .unwrap(),
        0
    );
    assert_eq!(
        anonymous_post(
            &app,
            "/api/v1/tree-hole/guest",
            serde_json::json!({"message":"Capacity recovered"}),
        )
        .await
        .status(),
        StatusCode::OK
    );

    // Client cancellation drops the reader and its capacity before the deadline.
    let request = tokio::spawn(app.clone().oneshot(stalled_request(&polled, &dropped, 4)));
    wait_for_reads(&polled, 5).await;
    request.abort();
    assert!(request.await.unwrap_err().is_cancelled());
    assert_eq!(dropped.load(Ordering::SeqCst), 5);
    assert_eq!(
        anonymous_post(
            &app,
            "/api/v1/tree-hole/guest",
            serde_json::json!({"message":"Cancellation recovered"}),
        )
        .await
        .status(),
        StatusCode::OK
    );
}

#[tokio::test]
async fn media_admission_rejects_excess_readers_and_releases_timed_out_slots() {
    let (_directory, app, pool) = setup().await;
    let session = login(&app).await;
    let polled = Arc::new(AtomicUsize::new(0));
    let dropped = Arc::new(AtomicUsize::new(0));
    let request = |path| {
        admin_headers(&session, "POST", path)
            .body(stalled_body(b"partial file", &polled, &dropped))
            .unwrap()
    };
    let image = tokio::spawn(app.clone().oneshot(request("/api/v1/content/upload")));
    let video = tokio::spawn(app.clone().oneshot(request("/api/v1/content/upload-video")));
    wait_for_reads(&polled, 2).await;
    let excess = app
        .clone()
        .oneshot(request("/api/v1/content/upload"))
        .await
        .unwrap();
    assert_eq!(excess.status(), StatusCode::SERVICE_UNAVAILABLE);
    assert_eq!(body_json(excess).await["retryable"], true);
    assert_eq!(polled.load(Ordering::SeqCst), 2);
    assert_eq!(dropped.load(Ordering::SeqCst), 1);

    tokio::time::pause();
    tokio::time::advance(crate::media::UPLOAD_TIMEOUT).await;
    for request in [image, video] {
        let response = request.await.unwrap().unwrap();
        assert_eq!(response.status(), StatusCode::REQUEST_TIMEOUT);
        assert_eq!(response.headers()[header::CONNECTION], "close");
        let error = body_json(response).await;
        assert_eq!(error["code"], "request_timeout");
        assert_eq!(error["retryable"], true);
    }
    tokio::time::resume();
    assert_eq!(dropped.load(Ordering::SeqCst), 3);
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT COUNT(*) FROM resource")
            .fetch_one(&pool)
            .await
            .unwrap(),
        0
    );
    let cancelled = tokio::spawn(app.clone().oneshot(request("/api/v1/content/upload")));
    wait_for_reads(&polled, 3).await;
    cancelled.abort();
    assert!(cancelled.await.unwrap_err().is_cancelled());
    assert_eq!(dropped.load(Ordering::SeqCst), 4);

    // Both slots must now accept input, including the one held by the cancelled request.
    let stalled = tokio::spawn(app.clone().oneshot(request("/api/v1/content/upload-video")));
    wait_for_reads(&polled, 4).await;
    let response = app
        .oneshot(
            admin_headers(&session, "POST", "/api/v1/content/upload")
                .body(Body::from(
                    b"\x89PNG\r\n\x1a\ncapacity recovered".as_slice(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    stalled.abort();
    assert!(stalled.await.unwrap_err().is_cancelled());
}

#[tokio::test]
async fn article_create_and_edit_share_bounded_body_capacity() {
    let (_directory, app, _pool) = setup().await;
    let session = login(&app).await;
    let polled = Arc::new(AtomicUsize::new(0));
    let dropped = Arc::new(AtomicUsize::new(0));
    let request = |method, path| {
        admin_headers(&session, method, path)
            .body(stalled_body(b"{", &polled, &dropped))
            .unwrap()
    };
    let mut uploads: Vec<_> = [
        ("POST", "/api/v1/content/articles"),
        ("PUT", "/api/v1/content/articles/1"),
        ("POST", "/api/v1/content/articles"),
        ("PUT", "/api/v1/content/articles/2"),
    ]
    .into_iter()
    .map(|(method, path)| tokio::spawn(app.clone().oneshot(request(method, path))))
    .collect();
    wait_for_reads(&polled, 4).await;
    let excess = app
        .clone()
        .oneshot(request("POST", "/api/v1/content/articles"))
        .await
        .unwrap();
    assert_eq!(excess.status(), StatusCode::SERVICE_UNAVAILABLE);
    assert_eq!(body_json(excess).await["retryable"], true);
    assert_eq!(polled.load(Ordering::SeqCst), 4);
    let cancelled = uploads.pop().unwrap();
    cancelled.abort();
    assert!(cancelled.await.unwrap_err().is_cancelled());
    uploads.push(tokio::spawn(
        app.oneshot(request("POST", "/api/v1/content/articles")),
    ));
    wait_for_reads(&polled, 5).await;
    for upload in uploads {
        upload.abort();
        assert!(upload.await.unwrap_err().is_cancelled());
    }
    assert_eq!(dropped.load(Ordering::SeqCst), 6);
}
