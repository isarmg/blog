use super::*;

#[tokio::test]
async fn validated_letter_limits_cover_worst_case_json_escaping() {
    let (_directory, app, pool) = setup().await;
    let session = login(&app).await;
    let content = json!({
        "recipient":"\0".repeat(100),
        "sender":"\0".repeat(100),
        "content":"\0".repeat(16_384),
        "is_public":false,
    });
    let response = admin(
        &app,
        &session,
        "PUT",
        "/api/v1/content/letter",
        content.clone(),
    )
    .await;
    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(body_json(response).await, content);
    let stored: String = sqlx::query_scalar("SELECT content FROM wei_yan WHERE type='letter'")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert!(stored.len() < 128 * 1024);
    let response = admin(&app, &session, "GET", "/api/v1/content/letter", Value::Null).await;
    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(body_json(response).await, content);
}

#[tokio::test]
async fn letter_reads_do_not_create_and_private_public_flow_is_isolated() {
    let (_directory, app, pool) = setup().await;
    let session = login(&app).await;
    assert!(public(&app, "/api/v1/letter").await.is_null());
    let response = admin(&app, &session, "GET", "/api/v1/content/letter", json!({})).await;
    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(
        body_json(response).await,
        json!({"recipient":"","sender":"","content":"","is_public":false})
    );
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT COUNT(*) FROM wei_yan")
            .fetch_one(&pool)
            .await
            .unwrap(),
        0
    );
    let mut draft = letter(false);
    for field in ["recipient", "sender", "content"] {
        let value = draft[field].as_str().unwrap();
        draft[field] = format!("\u{3000}{value}\t").into();
    }
    let response = admin(&app, &session, "PUT", "/api/v1/content/letter", draft).await;
    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(body_json(response).await, letter(false));
    let saved = admin(&app, &session, "GET", "/api/v1/content/letter", Value::Null).await;
    assert_eq!(saved.status(), StatusCode::OK);
    assert_eq!(body_json(saved).await, letter(false));
    assert!(public(&app, "/api/v1/letter").await.is_null());
    assert_eq!(
        admin(
            &app,
            &session,
            "PUT",
            "/api/v1/content/letter",
            letter(true)
        )
        .await
        .status(),
        StatusCode::OK
    );
    let visible = public(&app, "/api/v1/letter").await;
    assert_eq!(visible["recipient"], "Partner");
    assert_eq!(visible["content"], "First line\nSecond line <literal>");
    assert!(visible.get("is_public").is_none());
    assert_eq!(
        public(&app, "/api/v1/notes/page").await["total"],
        0,
        "letter must not become a note"
    );
    let response = admin(&app, &session, "GET", "/api/v1/content/notes", json!({})).await;
    assert_eq!(body_json(response).await["total"], 0);
    assert_eq!(
        admin(
            &app,
            &session,
            "PUT",
            "/api/v1/content/letter",
            letter(false)
        )
        .await
        .status(),
        StatusCode::OK
    );
    assert!(public(&app, "/api/v1/letter").await.is_null());
    sqlx::query("INSERT INTO user(id,username) VALUES(2,'other')")
        .execute(&pool)
        .await
        .unwrap();
    sqlx::query("INSERT INTO wei_yan(user_id,type,content,is_public) VALUES(2,'letter','malformed other owner',1)").execute(&pool).await.unwrap();
    assert!(
        public(&app, "/api/v1/letter").await.is_null(),
        "other owner's letter cannot appear"
    );
    assert_eq!(
        sqlx::query_scalar::<_, i64>(
            "SELECT COUNT(*) FROM wei_yan WHERE type='letter' AND user_id=1"
        )
        .fetch_one(&pool)
        .await
        .unwrap(),
        1
    );
}

#[tokio::test]
async fn concurrent_letter_puts_keep_single_owned_row() {
    let (_directory, app, pool) = setup().await;
    let session = login(&app).await;
    let mut second = letter(true);
    second["content"] = "Second complete draft".into();
    let (first, second_response) = tokio::join!(
        admin(
            &app,
            &session,
            "PUT",
            "/api/v1/content/letter",
            letter(false)
        ),
        admin(
            &app,
            &session,
            "PUT",
            "/api/v1/content/letter",
            second.clone()
        ),
    );
    assert_eq!(first.status(), StatusCode::OK);
    assert_eq!(second_response.status(), StatusCode::OK);
    assert_eq!(
        sqlx::query_scalar::<_, i64>(
            "SELECT COUNT(*) FROM wei_yan WHERE type='letter' AND user_id=1"
        )
        .fetch_one(&pool)
        .await
        .unwrap(),
        1
    );
    let response = admin(&app, &session, "GET", "/api/v1/content/letter", json!({})).await;
    let saved = body_json(response).await;
    assert!(
        saved == letter(false) || saved == second,
        "one complete payload wins, without mixing fields"
    );
}

#[tokio::test]
async fn letter_invalid_input_and_corrupt_storage_never_publish() {
    let (_directory, app, pool) = setup().await;
    let session = login(&app).await;
    for invalid in [
        json!({"recipient":"","sender":"Owner","content":"Body","is_public":true}),
        json!({"recipient":"Partner","sender":"","content":"Body","is_public":true}),
        json!({"recipient":"Partner","sender":"Owner","content":" ","is_public":true}),
        json!({"recipient":"x".repeat(101),"sender":"Owner","content":"Body","is_public":true}),
        json!({"recipient":"Partner","sender":"Owner","content":"x".repeat(16_385),"is_public":true}),
        json!({"recipient":"Partner","sender":"Owner","content":"Body","is_public":true,"user_id":2}),
        json!({"recipient":"Partner","sender":"Owner","content":[],"is_public":true}),
    ] {
        assert_eq!(
            admin(&app, &session, "PUT", "/api/v1/content/letter", invalid)
                .await
                .status(),
            StatusCode::BAD_REQUEST
        );
    }
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT COUNT(*) FROM wei_yan")
            .fetch_one(&pool)
            .await
            .unwrap(),
        0
    );
    let stored = json!({"recipient":"Partner","sender":"Owner","content":"Body"}).to_string();
    for invalid in [
        "not-json".to_owned(),
        json!({"recipient":"Partner","sender":"Owner","content":"Body","unknown":true}).to_string(),
        "x".repeat(128 * 1024 + 1),
    ] {
        sqlx::query("DELETE FROM wei_yan")
            .execute(&pool)
            .await
            .unwrap();
        sqlx::query("INSERT INTO wei_yan(user_id,type,content,is_public) VALUES(1,'letter',?,1)")
            .bind(invalid)
            .execute(&pool)
            .await
            .unwrap();
        let response = app
            .clone()
            .oneshot(
                Request::builder()
                    .uri("/api/v1/letter")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::CONFLICT);
    }
    sqlx::query("DELETE FROM wei_yan")
        .execute(&pool)
        .await
        .unwrap();
    for _ in 0..2 {
        sqlx::query("INSERT INTO wei_yan(user_id,type,content,is_public) VALUES(1,'letter',?,1)")
            .bind(&stored)
            .execute(&pool)
            .await
            .unwrap();
    }
    assert_eq!(
        admin(&app, &session, "GET", "/api/v1/content/letter", json!({}))
            .await
            .status(),
        StatusCode::CONFLICT
    );
    assert_eq!(
        admin(
            &app,
            &session,
            "PUT",
            "/api/v1/content/letter",
            letter(true)
        )
        .await
        .status(),
        StatusCode::CONFLICT
    );
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT COUNT(*) FROM wei_yan")
            .fetch_one(&pool)
            .await
            .unwrap(),
        2,
        "malformed singleton state is not silently rewritten"
    );
}
