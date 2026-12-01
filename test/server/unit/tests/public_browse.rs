use super::*;

async fn articles(app: &Router, query: &str) -> serde_json::Value {
    let response = app
        .clone()
        .oneshot(
            Request::builder()
                .uri(format!("/api/v1/articles?{query}"))
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK, "{query}");
    body_json(response).await
}

#[tokio::test]
async fn article_get_returns_the_incremented_view_count_and_head_is_read_only() {
    let (_dir, app, pool) = setup().await;
    sqlx::query("INSERT INTO article(id,user_id,sort_id,label_id,article_title,article_content,view_count) VALUES(1,1,1,1,'A title','A body',5)")
        .execute(&pool)
        .await
        .unwrap();
    let request = |method| {
        app.clone().oneshot(
            Request::builder()
                .method(method)
                .uri("/api/v1/articles/1")
                .body(Body::empty())
                .unwrap(),
        )
    };
    let first = request("GET").await.unwrap();
    assert_eq!(first.status(), StatusCode::OK);
    assert_eq!(body_json(first).await["view_count"], 6);
    let head = request("HEAD").await.unwrap();
    assert_eq!(head.status(), StatusCode::OK);
    assert!(to_bytes(head.into_body(), 0).await.unwrap().is_empty());
    let second = request("GET").await.unwrap();
    assert_eq!(second.status(), StatusCode::OK);
    assert_eq!(body_json(second).await["view_count"], 7);
    let stored: i64 = sqlx::query_scalar("SELECT view_count FROM article WHERE id=1")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(stored, 7);
}

#[tokio::test]
async fn public_browse_filters_count_and_page_in_the_same_stable_order() {
    let (_dir, app, pool) = setup().await;
    for id in 1..=28 {
        sqlx::query("INSERT INTO article(id,user_id,sort_id,label_id,article_title,article_content,recommend_status,create_time) VALUES(?,1,1,?,?,'A shared story',?,'2026-10-12 00:00:00')")
            .bind(id).bind(if id <= 26 { 1 } else { 2 })
            .bind(format!("Story {id}")).bind(i64::from(id % 2 == 0))
            .execute(&pool).await.unwrap();
    }
    sqlx::query("INSERT INTO article(id,user_id,sort_id,label_id,article_title,article_content,create_time) VALUES(29,1,2,3,'Different category','A shared story','2026-10-12 00:00:00')")
        .execute(&pool).await.unwrap();
    sqlx::query("UPDATE article SET deleted=1 WHERE id=28")
        .execute(&pool)
        .await
        .unwrap();
    let filter = "sort_id=1&label_id=1&recommended=true&search=story&size=12";
    let first = articles(&app, &format!("{filter}&page=1")).await;
    let second = articles(&app, &format!("{filter}&page=2")).await;
    assert_eq!(first["total"], 13);
    assert_eq!(second["total"], 13);
    assert_eq!(first["page"], 1);
    assert_eq!(second["page"], 2);
    assert_eq!(first["size"], 12);
    assert_eq!(second["size"], 12);
    assert_eq!(first["items"].as_array().unwrap().len(), 12);
    assert_eq!(second["items"].as_array().unwrap().len(), 1);
    let ids: Vec<_> = first["items"]
        .as_array()
        .unwrap()
        .iter()
        .chain(second["items"].as_array().unwrap())
        .map(|item| item["id"].as_i64().unwrap())
        .collect();
    assert_eq!(ids, (1..=13).rev().map(|n| n * 2).collect::<Vec<_>>());
    assert_eq!(articles(&app, "sort_id=1&label_id=2").await["total"], 1);
    assert_eq!(
        articles(&app, "sort_id=2&label_id=1").await,
        serde_json::json!({"items": [], "total": 0, "page": 1, "size": 12})
    );
    assert_eq!(articles(&app, "sort_id=2").await["items"][0]["id"], 29);
    assert_eq!(
        articles(&app, "sort_id=2&page=2&size=1").await,
        serde_json::json!({"items": [], "total": 1, "page": 2, "size": 1})
    );
    assert_eq!(
        articles(&app, &format!("{filter}&page=3")).await["items"],
        serde_json::json!([])
    );
}

#[tokio::test]
async fn public_search_treats_punctuation_as_literal_and_keeps_utf8_terms() {
    let (_dir, app, pool) = setup().await;
    sqlx::query("INSERT INTO article(id,user_id,sort_id,label_id,article_title,article_content) VALUES(1,1,1,1,?,?),(2,1,1,1,'1000 open docs','ordinary content')")
        .bind("100% _draft_ C:\\notes \"quoted\" 春日记 🙂😀")
        .bind("a body with 100% and _draft_ and 春日记")
        .execute(&pool).await.unwrap();
    for term in [
        "%",
        "_",
        "\"",
        "DR",
        "🙂",
        "🙂😀",
        "100%",
        "_draft_",
        "C:\\notes",
        "\"quoted\"",
        "春日记",
        "春日",
    ] {
        let encoded =
            percent_encoding::utf8_percent_encode(term, percent_encoding::NON_ALPHANUMERIC);
        let page = articles(&app, &format!("search={encoded}")).await;
        assert_eq!(page["total"], 1, "{term}");
        assert_eq!(page["items"][0]["id"], 1, "{term}");
    }
    assert_eq!(
        articles(&app, "search=DR&sort_id=1&label_id=1&page=2&size=1").await,
        serde_json::json!({"items": [], "total": 1, "page": 2, "size": 1})
    );
}

#[tokio::test]
async fn body_search_snippet_includes_the_full_match_and_context() {
    let (_dir, app, pool) = setup().await;
    let term = "春".repeat(198) + "🙂";
    let content = format!("{}before {term} after", "padding ".repeat(50));
    sqlx::query("INSERT INTO article(user_id,sort_id,label_id,article_title,article_content) VALUES(1,1,1,'A title',?)")
        .bind(content)
        .execute(&pool)
        .await
        .unwrap();
    let encoded = percent_encoding::utf8_percent_encode(&term, percent_encoding::NON_ALPHANUMERIC);
    let page = articles(&app, &format!("search={encoded}")).await;
    assert_eq!(page["total"], 1);
    let snippet = page["items"][0]["search_snippet"].as_str().unwrap();
    assert!(snippet.contains(&format!("before {term} after")));
}

#[tokio::test]
async fn article_edits_keep_search_current_when_title_or_body_changes() {
    let (_dir, app, pool) = setup().await;
    let session = login(&app).await;
    sqlx::raw_sql(
        "INSERT INTO sort(id,sort_name) VALUES(1,'Journal');
         INSERT INTO label(id,sort_id,label_name) VALUES(1,1,'Life');
         INSERT INTO article(id,user_id,sort_id,label_id,article_title,article_content)
         VALUES(1,1,1,1,'sunrise headline','pine chronicle');",
    )
    .execute(&pool)
    .await
    .unwrap();

    for (title, content, obsolete_term) in [
        ("sunrise headline", "pine chronicle", None),
        ("sunrise headline", "maple chronicle", Some("pine")),
        ("starlight headline", "maple chronicle", Some("sunrise")),
    ] {
        let response = admin(
            &app,
            &session,
            "PUT",
            "/api/v1/content/articles/1",
            serde_json::json!({
                "article_title": title, "article_content": content,
                "sort_id": 1, "label_id": 1, "view_status": true,
                "recommend_status": true, "comment_status": true
            }),
        )
        .await;
        assert_eq!(response.status(), StatusCode::OK);
        assert_eq!(body_json(response).await["recommend_status"], 1);
        for text in [title, content] {
            let term = text.split_once(' ').unwrap().0;
            let page = articles(&app, &format!("search={term}")).await;
            assert_eq!(page["total"], 1, "{term}");
            assert_eq!(page["items"][0]["id"], 1);
        }
        if let Some(term) = obsolete_term {
            assert_eq!(articles(&app, &format!("search={term}")).await["total"], 0);
        }
    }
}

#[tokio::test]
async fn public_search_with_embedded_nul_preserves_like_results_and_visibility() {
    let (_dir, app, pool) = setup().await;
    sqlx::raw_sql(
        "INSERT INTO article(id,user_id,sort_id,label_id,article_title,article_content,view_status,password,create_time) VALUES
         (1,1,1,1,'Title abc','Plain content',1,NULL,'2026-10-12 00:00:00'),
         (2,1,1,1,'Body result','Body abc',1,NULL,'2026-10-12 00:00:00'),
         (3,1,1,1,'Private abc','Plain content',0,NULL,'2026-10-12 00:00:00'),
         (4,1,1,1,'Protected body','Body abc',0,'fixture','2026-10-12 00:00:00'),
         (5,1,1,1,'Protected abc','Plain content',0,'fixture','2026-10-12 00:00:00')",
    )
    .execute(&pool)
    .await
    .unwrap();
    sqlx::query("INSERT INTO article(id,user_id,sort_id,label_id,article_title,article_content,create_time) VALUES(6,1,2,2,?,'Plain content','2026-10-12 00:00:00')")
        .bind("Other category abc\0Stored suffix")
        .execute(&pool)
        .await
        .unwrap();
    for (filter, expected) in [
        ("search=abc%00suffix", &[6, 5, 1, 2][..]),
        ("search=abc%00suffix&sort_id=1&label_id=1", &[5, 1, 2][..]),
    ] {
        let page = articles(&app, filter).await;
        assert_eq!(page["total"], expected.len());
        let items = page["items"].as_array().unwrap();
        let ids: Vec<_> = items
            .iter()
            .map(|item| item["id"].as_i64().unwrap())
            .collect();
        assert_eq!(ids, expected);
        let protected = items.iter().find(|item| item["id"] == 5).unwrap();
        assert!(protected["excerpt"].is_null());
        assert!(protected["search_snippet"].is_null());
    }
}
