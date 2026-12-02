use super::*;

#[tokio::test]
async fn article_writes_allow_markdown_that_expands_during_json_encoding() {
    let (_directory, app, pool) = setup().await;
    let session = login(&app).await;
    sqlx::raw_sql("INSERT INTO sort(id,sort_name) VALUES(1,'Category'); INSERT INTO label(id,sort_id,label_name) VALUES(1,1,'Label');")
        .execute(&pool)
        .await
        .unwrap();
    let mut content = "a\n\"\\b".repeat(400_000);
    let draft = |content: &str| {
        json!({
            "article_title": "Large Markdown",
            "article_content": content,
            "sort_id": 1,
            "label_id": 1,
            "view_status": true,
            "recommend_status": false,
            "comment_status": true
        })
    };
    assert_eq!(content.len(), 2_000_000);
    assert!(draft(&content).to_string().len() > 2 * 1024 * 1024);
    let create = admin(
        &app,
        &session,
        "POST",
        "/api/v1/content/articles",
        draft(&content),
    )
    .await;
    assert_eq!(create.status(), StatusCode::OK);
    let (id, saved): (i64, String) = sqlx::query_as("SELECT id,article_content FROM article")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(saved, content);
    content.replace_range(..1, "c");
    let path = format!("/api/v1/content/articles/{id}");
    let update = admin(&app, &session, "PUT", &path, draft(&content)).await;
    assert_eq!(update.status(), StatusCode::OK);
    let saved: String = sqlx::query_scalar("SELECT article_content FROM article WHERE id=?")
        .bind(id)
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(saved, content);
    content.push('d');
    let too_long = admin(&app, &session, "PUT", &path, draft(&content)).await;
    assert_eq!(too_long.status(), StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn malformed_reply_floor_is_rejected_without_creating_a_thread_or_receipt() {
    let (_directory, app, pool) = setup().await;
    sqlx::raw_sql(
        "INSERT INTO comment(id,source,type,parent_comment_id,floor_comment_id,comment_content) VALUES
         (1,0,'message',0,NULL,'Root'),(2,0,'message',1,NULL,'Malformed reply');",
    )
    .execute(&pool)
    .await
    .unwrap();
    let response = anonymous_post(
        &app,
        "/api/v1/message-comments",
        json!({"content":"Another reply","parent_comment_id":2}),
    )
    .await;
    assert_eq!(response.status(), StatusCode::CONFLICT);
    let counts: (i64, i64) = sqlx::query_as(
        "SELECT (SELECT COUNT(*) FROM comment),(SELECT COUNT(*) FROM comment_submission)",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(counts, (2, 0));
}

#[tokio::test]
async fn news_pagination_reaches_history_beyond_public_limit_and_scopes_updates() {
    let (_directory, app, pool) = setup().await;
    let session = login(&app).await;
    sqlx::query("INSERT INTO article(id,user_id,sort_id,label_id,article_title,article_content) VALUES(1,1,1,1,'First','Body'),(2,1,1,1,'Second','Body')").execute(&pool).await.unwrap();
    for id in 1..=105_i64 {
        sqlx::query("INSERT INTO wei_yan(id,user_id,content,type,source,is_public,create_time) VALUES(?,1,?,'news',1,1,'2026-10-12 00:00:00')")
            .bind(id).bind(format!("Update {id}")).execute(&pool).await.unwrap();
    }
    let response = admin(
        &app,
        &session,
        "GET",
        "/api/v1/content/articles/1/news?page=6&size=20",
        json!({}),
    )
    .await;
    assert_eq!(response.status(), StatusCode::OK);
    let history = body_json(response).await;
    assert_eq!(history["total"], 105);
    assert_eq!(history["page"], 6);
    assert_eq!(history["size"], 20);
    assert_eq!(history["items"].as_array().unwrap().len(), 5);
    assert_eq!(history["items"][4]["id"], 1);
    assert_eq!(
        public(&app, "/api/v1/articles/1/news")
            .await
            .as_array()
            .unwrap()
            .len(),
        100
    );
    let update = json!({"content":" Edited oldest ","create_time":"2026-10-10T12:00:00+02:00"});
    assert_eq!(
        admin(
            &app,
            &session,
            "PUT",
            "/api/v1/content/articles/2/news/1",
            update.clone()
        )
        .await
        .status(),
        StatusCode::NOT_FOUND
    );
    let response = admin(
        &app,
        &session,
        "PUT",
        "/api/v1/content/articles/1/news/1",
        update,
    )
    .await;
    assert_eq!(response.status(), StatusCode::OK);
    let changed = body_json(response).await;
    assert_eq!(changed["content"], "Edited oldest");
    assert_eq!(changed["create_time"], "2026-10-10 10:00:00");
    let response = admin(
        &app,
        &session,
        "PUT",
        "/api/v1/content/articles/1/news/1",
        json!({"content":"Retain date","create_time":null}),
    )
    .await;
    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(
        body_json(response).await["create_time"],
        changed["create_time"]
    );
    for invalid in [
        json!({"content":"","create_time":null}),
        json!({"content":"ok","create_time":"invalid"}),
        json!({"content":"ok","create_time":null,"source":2}),
    ] {
        assert_eq!(
            admin(
                &app,
                &session,
                "PUT",
                "/api/v1/content/articles/1/news/1",
                invalid
            )
            .await
            .status(),
            StatusCode::BAD_REQUEST
        );
    }
    assert_eq!(
        admin(
            &app,
            &session,
            "DELETE",
            "/api/v1/content/articles/1/news/1",
            json!({})
        )
        .await
        .status(),
        StatusCode::OK
    );
}

#[tokio::test]
async fn admin_news_distinguishes_empty_history_from_an_unavailable_article() {
    let (_directory, app, pool) = setup().await;
    let session = login(&app).await;
    sqlx::raw_sql(
        "INSERT INTO article(id,user_id,sort_id,label_id,article_title,article_content,view_status,password,deleted) VALUES
         (1,1,1,1,'Empty','Body',1,NULL,0),(2,1,1,1,'Protected','Body',0,'fixture',0),
         (3,1,1,1,'Deleted','Body',1,NULL,1);
         INSERT INTO wei_yan(id,content,type,source,is_public,create_time) VALUES
         (1,'Private update','news',2,0,'2026-10-12 00:00:00'),
         (2,'Deleted article update','news',3,1,'2026-10-12 00:00:00'),
         (3,'Orphan update','news',4,1,'2026-10-12 00:00:00');",
    )
    .execute(&pool)
    .await
    .unwrap();
    for (id, expected) in [
        (1, Some(json!({"items":[],"total":0,"page":1,"size":20}))),
        (
            2,
            Some(json!({
                "items":[{"id":1,"content":"Private update","create_time":"2026-10-12 00:00:00"}],
                "total":1,"page":1,"size":20,
            })),
        ),
        (3, None),
        (4, None),
    ] {
        let response = admin(
            &app,
            &session,
            "GET",
            &format!("/api/v1/content/articles/{id}/news"),
            Value::Null,
        )
        .await;
        if let Some(expected) = expected {
            assert_eq!(response.status(), StatusCode::OK, "article {id}");
            assert_eq!(body_json(response).await, expected);
        } else {
            assert_eq!(response.status(), StatusCode::NOT_FOUND, "article {id}");
            assert_eq!(body_json(response).await["code"], "not_found");
        }
    }
}

async fn publish_news_with_key(
    app: &Router,
    session: &AdminSession,
    article: i64,
    key: &str,
    value: Value,
) -> Response {
    app.clone()
        .oneshot(
            admin_headers(
                session,
                "POST",
                &format!("/api/v1/content/articles/{article}/news"),
            )
            .header("Idempotency-Key", key)
            .body(Body::from(value.to_string()))
            .unwrap(),
        )
        .await
        .unwrap()
}

async fn create_two_news_articles(app: &Router, auth: &AdminSession) -> (i64, i64) {
    assert_eq!(
        admin(
            app,
            auth,
            "POST",
            "/api/v1/content/categories",
            json!({"name":"Review"})
        )
        .await
        .status(),
        StatusCode::OK
    );
    assert_eq!(
        admin(
            app,
            auth,
            "POST",
            "/api/v1/content/labels",
            json!({"sort_id":1,"name":"Review"})
        )
        .await
        .status(),
        StatusCode::OK
    );
    let input = json!({"article_title":"Review article","article_content":"Review body","sort_id":1,"label_id":1,"view_status":true,"recommend_status":false,"comment_status":true});
    let first = admin(app, auth, "POST", "/api/v1/content/articles", input.clone()).await;
    assert_eq!(first.status(), StatusCode::OK);
    let id = body_json(first).await["id"].as_i64().unwrap();
    let second = admin(app, auth, "POST", "/api/v1/content/articles", input).await;
    assert_eq!(second.status(), StatusCode::OK);
    let other_id = body_json(second).await["id"].as_i64().unwrap();
    (id, other_id)
}

async fn assert_news_receipts_survive_reopen(pool: &SqlitePool, database: &std::path::Path) {
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT COUNT(*) FROM article_news_submission")
            .fetch_one(pool)
            .await
            .unwrap(),
        2
    );
    let before: Vec<(String, Vec<u8>, Option<i64>)> = sqlx::query_as(
        "SELECT request_id,request_hash,news_id FROM article_news_submission ORDER BY request_id",
    )
    .fetch_all(pool)
    .await
    .unwrap();
    close_fixture_pool(pool).await;
    let reopened = open_database(database).await.unwrap();
    let after: Vec<(String, Vec<u8>, Option<i64>)> = sqlx::query_as(
        "SELECT request_id,request_hash,news_id FROM article_news_submission ORDER BY request_id",
    )
    .fetch_all(&reopened)
    .await
    .unwrap();
    assert_eq!(
        before, after,
        "Live and deleted receipts survive database reopen"
    );
}

#[tokio::test]
async fn news_publish_retries_preserve_identity_and_deliberate_repeats() {
    let (directory, app, pool) = setup().await;
    let auth = login(&app).await;
    let (id, other_id) = create_two_news_articles(&app, &auth).await;
    let payload = json!({"content":"One intended update","create_time":null});
    let committed = publish_news_with_key(&app, &auth, id, "first-publish", payload.clone()).await;
    assert_eq!(committed.status(), StatusCode::OK);
    drop(committed); // Commit succeeded, but its response body never reached the editor.
    let retry = publish_news_with_key(&app, &auth, id, "first-publish", payload.clone()).await;
    assert_eq!(retry.status(), StatusCode::OK);
    let saved = body_json(retry).await;
    assert_eq!(
        admin(
            &app,
            &auth,
            "PUT",
            &format!("/api/v1/content/articles/{id}/news/{}", saved["id"]),
            json!({"content":"Edited after publication","create_time":null})
        )
        .await
        .status(),
        StatusCode::OK
    );
    let replay_after_edit =
        publish_news_with_key(&app, &auth, id, "first-publish", payload.clone()).await;
    assert_eq!(replay_after_edit.status(), StatusCode::OK);
    let replay_after_edit = body_json(replay_after_edit).await;
    assert_eq!(replay_after_edit["id"], saved["id"]);
    assert_eq!(
        replay_after_edit["content"], "Edited after publication",
        "Retry must not overwrite a later edit"
    );
    let public_path = format!("/api/v1/articles/{id}/news");
    assert_eq!(
        public(&app, &public_path).await.as_array().unwrap().len(),
        1
    );
    for (article, changed) in [
        (id, json!({"content":"Different","create_time":null})),
        (
            id,
            json!({"content":"One intended update","create_time":"2026-10-01T00:00:00Z"}),
        ),
        (other_id, payload.clone()),
    ] {
        assert_eq!(
            publish_news_with_key(&app, &auth, article, "first-publish", changed)
                .await
                .status(),
            StatusCode::CONFLICT
        );
    }
    let (one, two) = tokio::join!(
        publish_news_with_key(&app, &auth, id, "second-publish", payload.clone()),
        publish_news_with_key(&app, &auth, id, "second-publish", payload.clone())
    );
    assert_eq!(one.status(), StatusCode::OK);
    assert_eq!(two.status(), StatusCode::OK);
    assert_eq!(body_json(one).await["id"], body_json(two).await["id"]);
    assert_eq!(
        public(&app, &public_path).await.as_array().unwrap().len(),
        2,
        "A fresh key permits a deliberate identical update"
    );
    assert_eq!(
        admin(
            &app,
            &auth,
            "DELETE",
            &format!("/api/v1/content/articles/{id}/news/{}", saved["id"]),
            Value::Null
        )
        .await
        .status(),
        StatusCode::OK
    );
    assert_eq!(
        publish_news_with_key(&app, &auth, id, "first-publish", payload.clone())
            .await
            .status(),
        StatusCode::CONFLICT
    );
    assert_eq!(
        public(&app, &public_path).await.as_array().unwrap().len(),
        1
    );
    assert_eq!(
        publish_news_with_key(&app, &auth, id, "", payload)
            .await
            .status(),
        StatusCode::BAD_REQUEST
    );
    assert_news_receipts_survive_reopen(&pool, &directory.path().join("site.sqlite")).await;
}

#[tokio::test]
async fn paginated_content_keeps_counts_items_and_source_reads_in_one_snapshot() {
    use std::sync::atomic::{AtomicBool, Ordering};
    for (path, expected_total) in [
        ("/api/v1/articles", 1),
        ("/api/v1/content/articles", 1),
        ("/api/v1/content/articles/1/news", 1),
        ("/api/v1/notes/page", 1),
        ("/api/v1/content/notes", 1),
        ("/api/v1/links/page?kind=lovePhoto", 1),
        ("/api/v1/content/links", 1),
        ("/api/v1/content/tree-hole", 1),
        ("/api/v1/content/resources", 1),
        ("/api/v1/message-comments", 1),
        ("/api/v1/message-comments/3/replies", 1),
        ("/api/v1/love-comments", 1),
        ("/api/v1/love-comments/5/replies", 1),
        ("/api/v1/content/comments", 6),
        ("/api/v1/content/statistics", 1),
    ] {
        let (directory, app, fixture_pool) = setup().await;
        let auth = login(&app).await;
        sqlx::raw_sql(
            "INSERT INTO article(id,user_id,sort_id,label_id,article_title,article_content) VALUES(1,1,1,1,'Before edit','Body');
             INSERT INTO wei_yan(id,user_id,type,content,is_public,source) VALUES(1,1,'friend','Before edit',1,NULL),(2,1,'news','Before edit',1,1);
             INSERT INTO resource_path(id,title,type,status) VALUES(1,'Before edit','lovePhoto',1);
             INSERT INTO tree_hole(id,message) VALUES(1,'Before edit');
             INSERT INTO resource(id,type,path,status) VALUES(1,'image','/media/fixture.png',1);
             INSERT INTO comment(id,source,type,parent_comment_id,floor_comment_id,comment_content) VALUES
                (1,1,'article',0,NULL,'Article root'),(2,1,'article',1,1,'Article reply'),
                (3,0,'message',0,NULL,'Message root'),(4,0,'message',3,3,'Message reply'),
                (5,1,'love',0,NULL,'Love root'),(6,1,'love',5,5,'Love reply');",
        )
        .execute(&fixture_pool)
        .await
        .unwrap();
        let changed = Arc::new(AtomicBool::new(false));
        let observed = changed.clone();
        // Authentication uses the fixture pool. On the content pool, release of
        // the first source/count read commits a concurrent edit deterministically.
        // A transaction retains that connection until its whole page is assembled.
        let pool = sqlx::sqlite::SqlitePoolOptions::new()
            .max_connections(1)
            .after_release(move |connection, _| {
                let observed = observed.clone();
                Box::pin(async move {
                    if !observed.swap(true, Ordering::SeqCst) {
                        sqlx::raw_sql("BEGIN IMMEDIATE; UPDATE article SET deleted=1; DELETE FROM comment; DELETE FROM wei_yan; DELETE FROM resource_path; DELETE FROM tree_hole; DELETE FROM resource; COMMIT;")
                            .execute(connection).await?;
                    }
                    Ok(true)
                })
            })
            .connect_lazy_with((*fixture_pool.connect_options()).clone());
        let app = router(
            RouterState {
                pool: pool.clone(),
                ..fixture_state(directory.path(), &fixture_pool)
            },
            None,
        )
        .unwrap();
        let response = admin(&app, &auth, "GET", path, Value::Null).await;
        assert_eq!(response.status(), StatusCode::OK, "{path}");
        let body = body_json(response).await;
        if path.ends_with("/statistics") {
            assert_eq!(
                body,
                json!({"articles":1,"comments":6,"members":1,"categories":0})
            );
        } else {
            assert_eq!(body["total"], expected_total, "{path}");
            assert_eq!(
                body["items"].as_array().unwrap().len(),
                expected_total,
                "{path}"
            );
        }
        // Pool return hooks run asynchronously. A subsequent checkout waits for
        // the edit to commit; closing immediately can skip that return hook.
        let mut connection = pool.acquire().await.unwrap();
        assert!(
            changed.load(Ordering::SeqCst),
            "concurrent edit did not run: {path}"
        );
        let remaining: i64 = sqlx::query_scalar("SELECT (SELECT COUNT(*) FROM article WHERE deleted=0)+(SELECT COUNT(*) FROM comment)+(SELECT COUNT(*) FROM wei_yan)+(SELECT COUNT(*) FROM resource_path)+(SELECT COUNT(*) FROM tree_hole)+(SELECT COUNT(*) FROM resource)")
            .fetch_one(&mut *connection).await.unwrap();
        assert_eq!(remaining, 0, "concurrent edit did not commit: {path}");
        connection.close().await.unwrap();
        pool.close().await;
    }
}
