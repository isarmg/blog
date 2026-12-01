use super::*;

fn article(sort: i64, label: i64) -> serde_json::Value {
    serde_json::json!({
        "article_title":"Owned fixture", "article_content":"Test body", "article_cover":null,
        "video_url":null, "sort_id":sort, "label_id":label, "view_status":true,
        "recommend_status":false, "comment_status":true, "password":null, "tips":null
    })
}

async fn seed(pool: &SqlitePool) {
    sqlx::query("INSERT INTO sort(id,sort_name) VALUES(1,'A'),(2,'B')")
        .execute(pool)
        .await
        .unwrap();
    sqlx::query("INSERT INTO label(id,sort_id,label_name) VALUES(1,1,'Used'),(2,1,'Unused'),(3,2,'Other'),(4,1,'Concurrent')")
        .execute(pool).await.unwrap();
}

#[tokio::test]
async fn public_taxonomy_preserves_order_and_article_counts() {
    let (_directory, app, pool) = setup().await;
    seed(&pool).await;
    sqlx::raw_sql(
        "UPDATE label SET label_description='About this label' WHERE id=2;
         INSERT INTO sort(id,sort_name,priority) VALUES(3,'Empty',1);
         INSERT INTO article(id,user_id,sort_id,label_id,article_title,article_content,view_status,password,deleted)
         VALUES (1,1,1,1,'Public','Body',1,NULL,0),(2,1,1,1,'Protected','Body',0,'fixture',0),
         (3,1,1,1,'Hidden','Body',0,NULL,0),(4,1,1,1,'Deleted','Body',1,NULL,1),
         (5,1,2,3,'Other category','Body',1,NULL,0);",
    )
    .execute(&pool)
    .await
    .unwrap();
    let categories = app
        .clone()
        .oneshot(
            Request::get("/api/v1/categories")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(categories.status(), StatusCode::OK);
    assert_eq!(
        body_json(categories).await,
        serde_json::json!([
            {"id":3,"sort_name":"Empty","sort_description":null,"priority":1,"article_count":0},
            {"id":1,"sort_name":"A","sort_description":null,"priority":null,"article_count":2},
            {"id":2,"sort_name":"B","sort_description":null,"priority":null,"article_count":1}
        ])
    );
    let labels = [
        serde_json::json!({"id":1,"sort_id":1,"label_name":"Used","label_description":null,"article_count":2}),
        serde_json::json!({"id":2,"sort_id":1,"label_name":"Unused","label_description":"About this label","article_count":0}),
        serde_json::json!({"id":3,"sort_id":2,"label_name":"Other","label_description":null,"article_count":1}),
        serde_json::json!({"id":4,"sort_id":1,"label_name":"Concurrent","label_description":null,"article_count":0}),
    ];
    for (filter, indexes) in [
        ("", &[0, 1, 2, 3][..]),
        ("?sort_id=1", &[0, 1, 3]),
        ("?sort_id=2", &[2]),
        ("?sort_id=0", &[]),
        ("?sort_id=-1", &[]),
        ("?sort_id=999", &[]),
    ] {
        let response = app
            .clone()
            .oneshot(
                Request::get(format!("/api/v1/labels{filter}"))
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::OK, "{filter}");
        let expected: Vec<_> = indexes.iter().map(|&index| labels[index].clone()).collect();
        assert_eq!(
            body_json(response).await,
            serde_json::json!(expected),
            "{filter}"
        );
    }
}

#[tokio::test]
async fn taxonomy_names_count_raw_unicode_scalars_and_store_trimmed_text() {
    let (_directory, app, pool) = setup().await;
    let session = login(&app).await;
    seed(&pool).await;

    for (path, field, limit, error, fields, names_sql) in [
        (
            "/api/v1/content/categories",
            "sort_name",
            64,
            "分类名称无效",
            serde_json::json!({}),
            "SELECT sort_name FROM sort ORDER BY id",
        ),
        (
            "/api/v1/content/labels",
            "label_name",
            32,
            "标签名称无效",
            serde_json::json!({"sort_id":1}),
            "SELECT label_name FROM label ORDER BY id",
        ),
    ] {
        let input = |name: &str| {
            let mut input = fields.clone();
            input["name"] = name.into();
            input
        };
        let initial = "🙂".repeat(limit - 2);
        let created = admin(
            &app,
            &session,
            "POST",
            path,
            input(&format!("\u{3000}{initial} ")),
        )
        .await;
        assert_eq!(created.status(), StatusCode::OK);
        let created = body_json(created).await;
        assert_eq!(created[field], initial);
        let item = format!("{path}/{}", created["id"]);
        let updated = "界".repeat(limit - 2);
        let saved = admin(
            &app,
            &session,
            "PUT",
            &item,
            input(&format!("\u{3000}{updated} ")),
        )
        .await;
        assert_eq!(saved.status(), StatusCode::OK);
        assert_eq!(body_json(saved).await[field], updated);
        let before: Vec<String> = sqlx::query_scalar(names_sql)
            .fetch_all(&pool)
            .await
            .unwrap();
        let overlong = format!("\u{3000}{initial}  ");
        for (method, uri) in [("POST", path), ("PUT", item.as_str())] {
            for name in ["\t\u{3000}", &overlong] {
                let rejected = admin(&app, &session, method, uri, input(name)).await;
                assert_eq!(rejected.status(), StatusCode::BAD_REQUEST, "{method} {uri}");
                assert_eq!(body_json(rejected).await["message"], error);
            }
        }
        let after: Vec<String> = sqlx::query_scalar(names_sql)
            .fetch_all(&pool)
            .await
            .unwrap();
        assert_eq!(after, before);
    }
}

#[tokio::test]
async fn used_label_cannot_move_but_can_be_renamed_and_unused_label_can_move() {
    let (_directory, app, pool) = setup().await;
    let session = login(&app).await;
    seed(&pool).await;
    let created = admin(
        &app,
        &session,
        "POST",
        "/api/v1/content/articles",
        article(1, 1),
    )
    .await;
    assert_eq!(created.status(), StatusCode::OK);
    let moved = admin(
        &app,
        &session,
        "PUT",
        "/api/v1/content/labels/1",
        serde_json::json!({"sort_id":2,"name":"Used","description":null}),
    )
    .await;
    assert_eq!(moved.status(), StatusCode::CONFLICT);
    assert!(
        body_json(moved).await["message"]
            .as_str()
            .unwrap()
            .contains("不能更改分类")
    );
    for (label_id, expected) in [
        (999, StatusCode::NOT_FOUND),
        (1, StatusCode::CONFLICT),
        (2, StatusCode::BAD_REQUEST),
    ] {
        let response = admin(
            &app,
            &session,
            "PUT",
            &format!("/api/v1/content/labels/{label_id}"),
            serde_json::json!({"sort_id":999,"name":"Missing destination","description":null}),
        )
        .await;
        assert_eq!(response.status(), expected);
    }
    let renamed = admin(
        &app,
        &session,
        "PUT",
        "/api/v1/content/labels/1",
        serde_json::json!({"sort_id":1,"name":"Renamed","description":"Updated"}),
    )
    .await;
    assert_eq!(renamed.status(), StatusCode::OK);
    assert_eq!(body_json(renamed).await["label_name"], "Renamed");
    sqlx::query("INSERT INTO article(user_id,sort_id,label_id,article_title,article_content,deleted) VALUES(1,1,2,'Deleted','Body',1)")
        .execute(&pool).await.unwrap();
    let unused = admin(
        &app,
        &session,
        "PUT",
        "/api/v1/content/labels/2",
        serde_json::json!({"sort_id":2,"name":"Unused","description":null}),
    )
    .await;
    assert_eq!(unused.status(), StatusCode::OK);
    assert_eq!(body_json(unused).await["sort_id"], 2);
    let stored: (i64, i64) = sqlx::query_as("SELECT sort_id,label_id FROM article WHERE deleted=0")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(stored, (1, 1));
}

#[tokio::test]
async fn article_create_and_update_reject_mismatched_or_missing_taxonomy_without_changes() {
    let (_directory, app, pool) = setup().await;
    let session = login(&app).await;
    seed(&pool).await;
    for (sort, label) in [(1, 3), (2, 1), (999, 1), (1, 999)] {
        let response = admin(
            &app,
            &session,
            "POST",
            "/api/v1/content/articles",
            article(sort, label),
        )
        .await;
        assert_eq!(response.status(), StatusCode::BAD_REQUEST);
    }
    let created = admin(
        &app,
        &session,
        "POST",
        "/api/v1/content/articles",
        article(1, 1),
    )
    .await;
    assert_eq!(created.status(), StatusCode::OK);
    let id = body_json(created).await["id"].as_i64().unwrap();
    let path = format!("/api/v1/content/articles/{id}");
    for (sort, label) in [(1, 3), (2, 1), (999, 1), (1, 999)] {
        let response = admin(&app, &session, "PUT", &path, article(sort, label)).await;
        assert_eq!(response.status(), StatusCode::BAD_REQUEST);
        assert_eq!(
            body_json(response).await["message"],
            "标签不属于所选分类，请重新选择分类和标签"
        );
    }
    let mut protected = article(2, 1);
    protected["view_status"] = false.into();
    let response = admin(&app, &session, "PUT", &path, protected.clone()).await;
    assert_eq!(response.status(), StatusCode::BAD_REQUEST);
    assert_eq!(
        body_json(response).await["message"],
        "加密文章必须设置访问密码"
    );
    let stored: (i64, i64, bool, Option<String>) =
        sqlx::query_as("SELECT sort_id,label_id,view_status,password FROM article WHERE id=?")
            .bind(id)
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(stored, (1, 1, true, None));

    sqlx::query("UPDATE article SET view_status=0,password='existing hash' WHERE id=?")
        .bind(id)
        .execute(&pool)
        .await
        .unwrap();
    protected["sort_id"] = 1.into();
    let response = admin(&app, &session, "PUT", &path, protected.clone()).await;
    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(body_json(response).await["password_required"], 1);
    let stored_password: String = sqlx::query_scalar("SELECT password FROM article WHERE id=?")
        .bind(id)
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(stored_password, "existing hash");

    sqlx::query("UPDATE article SET deleted=1,password=NULL WHERE id=?")
        .bind(id)
        .execute(&pool)
        .await
        .unwrap();
    protected["sort_id"] = 2.into();
    for unavailable in [path, "/api/v1/content/articles/999".into()] {
        let response = admin(&app, &session, "PUT", &unavailable, protected.clone()).await;
        assert_eq!(response.status(), StatusCode::NOT_FOUND);
    }
}

#[tokio::test]
async fn concurrent_label_move_and_article_writes_cannot_commit_an_inconsistent_pair() {
    let (_directory, app, pool) = setup().await;
    let session = login(&app).await;
    seed(&pool).await;
    let (created, moved) = tokio::join!(
        admin(
            &app,
            &session,
            "POST",
            "/api/v1/content/articles",
            article(1, 4)
        ),
        admin(
            &app,
            &session,
            "PUT",
            "/api/v1/content/labels/4",
            serde_json::json!({"sort_id":2,"name":"Concurrent","description":null})
        )
    );
    assert!(matches!(
        (created.status(), moved.status()),
        (StatusCode::OK, StatusCode::CONFLICT) | (StatusCode::BAD_REQUEST, StatusCode::OK)
    ));
    let created = admin(
        &app,
        &session,
        "POST",
        "/api/v1/content/articles",
        article(1, 1),
    )
    .await;
    assert_eq!(created.status(), StatusCode::OK);
    let id = body_json(created).await["id"].as_i64().unwrap();
    let article_path = format!("/api/v1/content/articles/{id}");
    let (updated, moved) = tokio::join!(
        admin(&app, &session, "PUT", &article_path, article(1, 2)),
        admin(
            &app,
            &session,
            "PUT",
            "/api/v1/content/labels/2",
            serde_json::json!({"sort_id":2,"name":"Unused","description":null})
        )
    );
    assert!(matches!(
        (updated.status(), moved.status()),
        (StatusCode::OK, StatusCode::CONFLICT) | (StatusCode::BAD_REQUEST, StatusCode::OK)
    ));
    let inconsistent: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM article a LEFT JOIN label l ON l.id=a.label_id LEFT JOIN sort s ON s.id=a.sort_id WHERE a.deleted=0 AND (l.id IS NULL OR s.id IS NULL OR a.sort_id<>l.sort_id)")
        .fetch_one(&pool).await.unwrap();
    assert_eq!(inconsistent, 0);
}

#[tokio::test]
async fn deleting_an_empty_category_removes_its_labels_before_id_reuse() {
    let (_directory, app, pool) = setup().await;
    let session = login(&app).await;
    seed(&pool).await;
    let path = "/api/v1/content/categories/2";
    sqlx::raw_sql(
        "UPDATE home_sections SET enabled=0;
         INSERT INTO home_sections(title,kind,sort_id) VALUES('Only category','category',2);
         INSERT INTO article(id,user_id,sort_id,label_id,article_title,article_content,view_status)
         VALUES(42,1,2,3,'Private article','Body',0);",
    )
    .execute(&pool)
    .await
    .unwrap();
    for (deleted, expected_message) in [
        (0, "分类中还有文章"),
        (1, "请先启用其他首页栏目，再删除此分类"),
    ] {
        sqlx::query("UPDATE article SET deleted=? WHERE id=42")
            .bind(deleted)
            .execute(&pool)
            .await
            .unwrap();
        let response = admin(&app, &session, "DELETE", path, serde_json::json!({})).await;
        assert_eq!(response.status(), StatusCode::CONFLICT);
        assert_eq!(body_json(response).await["message"], expected_message);
    }
    let preserved: (i64, i64) = sqlx::query_as(
        "SELECT (SELECT COUNT(*) FROM label WHERE sort_id=2),
                (SELECT COUNT(*) FROM home_sections WHERE sort_id=2)",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(preserved, (1, 1));

    sqlx::query("UPDATE home_sections SET enabled=1 WHERE kind='latest'")
        .execute(&pool)
        .await
        .unwrap();
    let deleted = admin(&app, &session, "DELETE", path, serde_json::json!({})).await;
    assert_eq!(deleted.status(), StatusCode::OK);
    assert_eq!(
        body_json(deleted).await,
        serde_json::json!({"deleted":true})
    );
    let sections: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM home_sections WHERE sort_id=2")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(sections, 0);
    let remaining: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM label WHERE sort_id=2")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(
        remaining, 0,
        "Deleted categories must not leave visible orphan labels or attach them to a later category that reuses the ID"
    );
    let created = admin(
        &app,
        &session,
        "POST",
        "/api/v1/content/categories",
        serde_json::json!({"name":"Replacement","description":null,"priority":0}),
    )
    .await;
    assert_eq!(created.status(), StatusCode::OK);
    let id = body_json(created).await["id"].as_i64().unwrap();
    let inherited: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM label WHERE sort_id=?")
        .bind(id)
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(inherited, 0);
}

#[tokio::test]
async fn category_deletion_and_label_creation_cannot_leave_orphan_labels() {
    let (_directory, app, pool) = setup().await;
    let session = login(&app).await;
    seed(&pool).await;
    let (deleted, created) = tokio::join!(
        admin(
            &app,
            &session,
            "DELETE",
            "/api/v1/content/categories/2",
            serde_json::json!({})
        ),
        admin(
            &app,
            &session,
            "POST",
            "/api/v1/content/labels",
            serde_json::json!({"sort_id":2,"name":"New tag","description":null})
        )
    );
    assert_eq!(deleted.status(), StatusCode::OK);
    assert!(matches!(
        created.status(),
        StatusCode::OK | StatusCode::BAD_REQUEST
    ));
    let orphans: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM label l LEFT JOIN sort s ON s.id=l.sort_id WHERE s.id IS NULL",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(orphans, 0);
}

async fn create_with_key(
    app: &Router,
    session: &(String, String),
    key: &str,
    value: serde_json::Value,
) -> Response {
    app.clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/v1/content/articles")
                .header(header::HOST, "127.0.0.1:18881")
                .header(header::ORIGIN, "http://127.0.0.1:18881")
                .header("sec-fetch-site", "same-origin")
                .header(header::COOKIE, &session.0)
                .header("x-csrf-token", &session.1)
                .header(header::CONTENT_TYPE, "application/json")
                .header("Idempotency-Key", key)
                .body(Body::from(value.to_string()))
                .unwrap(),
        )
        .await
        .unwrap()
}

#[tokio::test]
async fn article_create_receipt_tracks_initial_payload_and_current_article() {
    let (_dir, app, pool) = setup().await;
    seed(&pool).await;
    let session = login(&app).await;
    let original = article(1, 1);
    let mut bad = original.clone();
    bad["article_title"] = "".into();
    assert_eq!(
        create_with_key(&app, &session, "stable-key", bad)
            .await
            .status(),
        StatusCode::BAD_REQUEST
    );
    let first = create_with_key(&app, &session, "stable-key", original.clone()).await;
    assert_eq!(first.status(), StatusCode::OK);
    let first = body_json(first).await;
    let id = first["id"].as_i64().unwrap();
    let mut edited = original.clone();
    edited["article_title"] = "Edited after initial save".into();
    assert_eq!(
        admin(
            &app,
            &session,
            "PUT",
            &format!("/api/v1/content/articles/{id}"),
            edited.clone()
        )
        .await
        .status(),
        StatusCode::OK
    );
    let replay = create_with_key(&app, &session, "stable-key", original.clone()).await;
    assert_eq!(replay.status(), StatusCode::OK);
    let replay = body_json(replay).await;
    assert_eq!(replay["id"], id);
    assert_eq!(replay["article_title"], edited["article_title"]);
    assert_eq!(
        create_with_key(&app, &session, "stable-key", edited)
            .await
            .status(),
        StatusCode::CONFLICT
    );
    assert_eq!(
        admin(
            &app,
            &session,
            "DELETE",
            &format!("/api/v1/content/articles/{id}"),
            serde_json::json!({})
        )
        .await
        .status(),
        StatusCode::OK
    );
    assert_eq!(
        create_with_key(&app, &session, "stable-key", original)
            .await
            .status(),
        StatusCode::CONFLICT
    );
    let count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM article")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(count, 1);
}

#[tokio::test]
async fn article_search_uses_html_utf16_limit() {
    let (_dir, app, pool) = setup().await;
    seed(&pool).await;
    let session = login(&app).await;
    let mut value = article(1, 1);
    value["article_title"] = "文".repeat(80).into();
    assert_eq!(
        admin(&app, &session, "POST", "/api/v1/content/articles", value)
            .await
            .status(),
        StatusCode::OK
    );
    for (search, status, total) in [
        ("文".repeat(80), StatusCode::OK, Some(1)),
        ("😀".repeat(100), StatusCode::OK, Some(0)),
        ("😀".repeat(101), StatusCode::BAD_REQUEST, None),
    ] {
        let query =
            percent_encoding::utf8_percent_encode(&search, percent_encoding::NON_ALPHANUMERIC)
                .to_string();
        let response = app
            .clone()
            .oneshot(
                Request::builder()
                    .uri(format!("/api/v1/articles?search={query}"))
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(response.status(), status);
        if let Some(total) = total {
            assert_eq!(body_json(response).await["total"], total);
        }
    }
}

#[tokio::test]
async fn hard_deleted_ids_are_never_reused() {
    let (_dir, _app, pool) = setup().await;
    for (table, columns, values) in [
        ("comment", "source,comment_content", "1,'test'"),
        ("resource_path", "title", "'test'"),
        ("wei_yan", "content", "'test'"),
        ("tree_hole", "message", "'test'"),
        ("family", "man_name", "'test'"),
        ("sort", "sort_name", "'test'"),
        ("label", "sort_id,label_name", "1,'test'"),
    ] {
        let insert = format!("INSERT INTO {table}({columns}) VALUES({values})");
        let first = sqlx::query(sqlx::AssertSqlSafe(insert.clone()))
            .execute(&pool)
            .await
            .unwrap()
            .last_insert_rowid();
        sqlx::query(sqlx::AssertSqlSafe(format!(
            "DELETE FROM {table} WHERE id=?"
        )))
        .bind(first)
        .execute(&pool)
        .await
        .unwrap();
        let second = sqlx::query(sqlx::AssertSqlSafe(insert))
            .execute(&pool)
            .await
            .unwrap()
            .last_insert_rowid();
        assert!(second > first, "{table} reused {first}");
        let changed = sqlx::query(sqlx::AssertSqlSafe(format!(
            "DELETE FROM {table} WHERE id=?"
        )))
        .bind(first)
        .execute(&pool)
        .await
        .unwrap();
        assert_eq!(changed.rows_affected(), 0);
    }
}

#[tokio::test]
async fn concurrent_article_replays_share_one_receipt_on_a_single_connection() {
    let (_dir, app, pool) = setup_with_pool_limit(1).await;
    seed(&pool).await;
    let session = login(&app).await;
    let (first, second) = tokio::time::timeout(std::time::Duration::from_secs(10), async {
        tokio::join!(
            create_with_key(&app, &session, "concurrent", article(1, 1)),
            create_with_key(&app, &session, "concurrent", article(1, 1))
        )
    })
    .await
    .expect("a receipt must not perform nested pool checkout");
    assert_eq!(first.status(), StatusCode::OK);
    assert_eq!(second.status(), StatusCode::OK);
    assert_eq!(body_json(first).await["id"], body_json(second).await["id"]);
    let count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM article")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(count, 1);
}

#[tokio::test]
async fn failed_taxonomy_leaves_key_available_and_unkeyed_posts_remain_independent() {
    let (_dir, app, pool) = setup().await;
    seed(&pool).await;
    let session = login(&app).await;
    assert_eq!(
        create_with_key(&app, &session, "correctable", article(1, 3))
            .await
            .status(),
        StatusCode::BAD_REQUEST
    );
    assert_eq!(
        create_with_key(&app, &session, "correctable", article(1, 1))
            .await
            .status(),
        StatusCode::OK
    );
    for _ in 0..2 {
        assert_eq!(
            admin(
                &app,
                &session,
                "POST",
                "/api/v1/content/articles",
                article(1, 1)
            )
            .await
            .status(),
            StatusCode::OK
        );
    }
    let count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM article")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(count, 3);
}

#[tokio::test]
async fn article_receipt_survives_database_reopen_with_initial_fingerprint() {
    let (dir, app, pool) = setup().await;
    seed(&pool).await;
    let session = login(&app).await;
    let original = article(1, 1);
    assert_eq!(
        create_with_key(&app, &session, "durable", original.clone())
            .await
            .status(),
        StatusCode::OK
    );
    let before: (Vec<u8>, i64) = sqlx::query_as(
        "SELECT request_hash,article_id FROM article_submission WHERE request_id='durable'",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    // Keep the canonical payload bytes stable for receipts already on disk.
    assert_eq!(
        blog_application::hexadecimal(&before.0),
        "7c2d5250c90714c90af45f73deb19bd30c3e2a78cbe6fb898bcd87795d8ba3b0"
    );
    let mut updated = original;
    updated["article_title"] = "changed".into();
    assert_eq!(
        admin(
            &app,
            &session,
            "PUT",
            &format!("/api/v1/content/articles/{}", before.1),
            updated
        )
        .await
        .status(),
        StatusCode::OK
    );
    close_fixture_pool(&pool).await;
    let reopened = open_database(&dir.path().join("site.sqlite"))
        .await
        .unwrap();
    let after: (Vec<u8>, i64) = sqlx::query_as(
        "SELECT request_hash,article_id FROM article_submission WHERE request_id='durable'",
    )
    .fetch_one(&reopened)
    .await
    .unwrap();
    assert_eq!(before, after);
}
