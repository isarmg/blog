use super::*;

struct PausedAdministratorBody {
    entered: Option<tokio::sync::oneshot::Sender<()>>,
    release: tokio::sync::oneshot::Receiver<axum::body::Bytes>,
    sent: bool,
}

impl http_body::Body for PausedAdministratorBody {
    type Data = axum::body::Bytes;
    type Error = std::convert::Infallible;

    fn poll_frame(
        mut self: std::pin::Pin<&mut Self>,
        context: &mut std::task::Context<'_>,
    ) -> std::task::Poll<Option<Result<http_body::Frame<Self::Data>, Self::Error>>> {
        use std::{future::Future, task::Poll};

        if let Some(entered) = self.entered.take() {
            entered.send(()).expect("body observer remains available");
        }
        if self.sent {
            return Poll::Ready(None);
        }
        match std::pin::Pin::new(&mut self.release).poll(context) {
            Poll::Pending => Poll::Pending,
            Poll::Ready(bytes) => {
                self.sent = true;
                Poll::Ready(Some(Ok(http_body::Frame::data(
                    bytes.expect("test releases the paused request body"),
                ))))
            }
        }
    }
}

async fn pause_administrator_request(
    app: &Router,
    session: &AdminSession,
    path: &str,
    content_type: &str,
) -> (
    tokio::task::JoinHandle<Response>,
    tokio::sync::oneshot::Sender<axum::body::Bytes>,
) {
    let (entered, observed) = tokio::sync::oneshot::channel();
    let (release, resume) = tokio::sync::oneshot::channel();
    let request = session
        .request("POST", path)
        .header(header::CONTENT_TYPE, content_type)
        .body(Body::new(PausedAdministratorBody {
            entered: Some(entered),
            release: resume,
            sent: false,
        }))
        .unwrap();
    let app = app.clone();
    let task = tokio::spawn(async move { app.oneshot(request).await.unwrap() });
    // A request body is consumed only after the route's authentication gate.
    tokio::time::timeout(std::time::Duration::from_secs(5), observed)
        .await
        .expect("administrator request reaches body extraction")
        .expect("administrator request announces body extraction");
    (task, release)
}

#[tokio::test]
async fn content_mutations_recheck_revocable_authority_after_request_body_waits() {
    for change in [
        "UPDATE _common_admin_sessions SET revoked_at_micros=1",
        "UPDATE _common_admin_sessions SET idle_expires_at_micros=created_at_micros+1",
        "UPDATE _common_administrators SET active=0",
        "UPDATE _common_administrators SET session_version=session_version+1",
    ] {
        let (_directory, app, pool) = setup().await;
        let session = login(&app).await;
        let (request, release) = pause_administrator_request(
            &app,
            &session,
            "/api/v1/content/categories",
            "application/json",
        )
        .await;
        sqlx::query(change).execute(&pool).await.unwrap();
        release
            .send(json!({"name":"Rejected category"}).to_string().into())
            .unwrap();
        let response = request.await.unwrap();
        assert_eq!(response.status(), StatusCode::UNAUTHORIZED, "{change}");
        assert_eq!(
            sqlx::query_scalar::<_, i64>("SELECT COUNT(*) FROM sort")
                .fetch_one(&pool)
                .await
                .unwrap(),
            0,
            "{change}"
        );
    }
}

#[tokio::test]
async fn media_upload_rechecks_authority_before_publishing_a_file_or_resource() {
    use blog_application::hexadecimal;
    use sha2::{Digest, Sha256};

    let (directory, app, pool) = setup().await;
    let session = login(&app).await;
    let (request, release) =
        pause_administrator_request(&app, &session, "/api/v1/content/upload", "image/png").await;
    sqlx::query("UPDATE _common_admin_sessions SET revoked_at_micros=1")
        .execute(&pool)
        .await
        .unwrap();
    let bytes = b"\x89PNG\r\n\x1a\nrevoked upload";
    release.send(bytes.as_slice().into()).unwrap();
    assert_eq!(request.await.unwrap().status(), StatusCode::UNAUTHORIZED);
    assert!(
        !directory
            .path()
            .join(format!("{}.png", hexadecimal(&Sha256::digest(bytes))))
            .exists()
    );
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT COUNT(*) FROM resource")
            .fetch_one(&pool)
            .await
            .unwrap(),
        0
    );
}

#[tokio::test]
async fn article_mutation_rechecks_authority_after_waiting_for_a_database_writer() {
    let (_directory, app, pool) = setup_with_pool_limit(2).await;
    let session = login(&app).await;
    sqlx::raw_sql("INSERT INTO sort(id,sort_name) VALUES(1,'Category'); INSERT INTO label(id,sort_id,label_name) VALUES(1,1,'Label');")
        .execute(&pool).await.unwrap();
    let (request, release) = pause_administrator_request(
        &app,
        &session,
        "/api/v1/content/articles",
        "application/json",
    )
    .await;
    let mut writer = pool.begin_with("BEGIN IMMEDIATE").await.unwrap();
    sqlx::query("UPDATE _common_administrators SET session_version=session_version+1")
        .execute(&mut *writer)
        .await
        .unwrap();
    release
        .send(
            json!({"article_title":"Rejected article","article_content":"Body","sort_id":1,"label_id":1,"view_status":true,"recommend_status":false,"comment_status":true})
                .to_string().into(),
        )
        .unwrap();
    tokio::time::timeout(std::time::Duration::from_secs(5), async {
        while pool.num_idle() != 0 {
            tokio::task::yield_now().await;
        }
    })
    .await
    .expect("article request waits for the held database writer");
    assert!(!request.is_finished());
    writer.commit().await.unwrap();
    assert_eq!(request.await.unwrap().status(), StatusCode::UNAUTHORIZED);
    for table in ["article", "article_submission"] {
        assert_eq!(
            sqlx::query_scalar::<_, i64>(sqlx::AssertSqlSafe(format!(
                "SELECT COUNT(*) FROM {table}"
            )))
            .fetch_one(&pool)
            .await
            .unwrap(),
            0,
            "{table}"
        );
    }
}

#[tokio::test]
async fn management_routes_require_administrator_and_csrf() {
    let (_directory, app, _pool) = setup().await;
    let session = login(&app).await;
    let response = admin(&app, &session, "GET", "/api/v1/content/letter", Value::Null).await;
    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(response.headers()[header::CACHE_CONTROL], "no-store");
    for (method, path, value) in [
        (
            "PUT",
            "/api/v1/content/notes/1",
            note("Content", None, true),
        ),
        ("PUT", "/api/v1/content/letter", letter(true)),
        ("GET", "/api/v1/content/letter", json!({})),
        (
            "PUT",
            "/api/v1/content/articles/1/news/1",
            json!({"content":"Update","create_time":null}),
        ),
    ] {
        let response = app
            .clone()
            .oneshot(
                Request::builder()
                    .method(method)
                    .uri(path)
                    .header(header::CONTENT_TYPE, "application/json")
                    .body(Body::from(value.to_string()))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(
            response.status(),
            StatusCode::UNAUTHORIZED,
            "{method} {path}"
        );
        if method == "PUT" {
            let response = app
                .clone()
                .oneshot(
                    same_origin_request(method, path)
                        .header(header::COOKIE, &session.cookie)
                        .header(header::CONTENT_TYPE, "application/json")
                        .body(Body::from(value.to_string()))
                        .unwrap(),
                )
                .await
                .unwrap();
            assert_eq!(
                response.status(),
                StatusCode::FORBIDDEN,
                "no CSRF: {method} {path}"
            );
        }
    }
}
