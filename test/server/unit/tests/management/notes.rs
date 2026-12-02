use super::*;

#[tokio::test]
async fn notes_images_visibility_and_edits_complete_real_request_flow() {
    let (_directory, app, pool) = setup().await;
    let session = login(&app).await;
    let image = uploaded_image(&app, &session).await;
    let response = admin(
        &app,
        &session,
        "POST",
        "/api/v1/content/notes",
        note(" Private draft ", Some(&image), false),
    )
    .await;
    assert_eq!(response.status(), StatusCode::OK);
    let created = body_json(response).await;
    let id = created["id"].as_i64().unwrap();
    assert_eq!(created["content"], "Private draft");
    assert_eq!(created["image_path"], image);
    assert_eq!(created["is_public"], 0);
    assert_eq!(public(&app, "/api/v1/notes/page").await["total"], 0);
    let response = admin(
        &app,
        &session,
        "PUT",
        &format!("/api/v1/content/notes/{id}"),
        note("Edited and published", Some(&image), true),
    )
    .await;
    assert_eq!(response.status(), StatusCode::OK);
    let edited = body_json(response).await;
    assert_eq!(edited["id"], id);
    assert_eq!(edited["create_time"], created["create_time"]);
    let visible = public(&app, "/api/v1/notes/page").await;
    assert_eq!(visible["items"][0]["content"], "Edited and published");
    assert_eq!(visible["items"][0]["image_path"], image);
    assert!(edited.get("like_count").is_none());
    let mut public_fields = edited;
    public_fields["like_count"] = json!(0);
    assert_eq!(visible["items"][0], public_fields);
    let visibility = format!("/api/v1/content/notes/{id}/visibility");
    for is_public in [false, false, true] {
        let response = admin(
            &app,
            &session,
            "PUT",
            &visibility,
            json!({"is_public": is_public}),
        )
        .await;
        assert_eq!(response.status(), StatusCode::OK);
        let mut expected = public_fields.clone();
        expected.as_object_mut().unwrap().remove("like_count");
        expected["is_public"] = json!(i64::from(is_public));
        assert_eq!(body_json(response).await, expected);
        assert_eq!(
            public(&app, "/api/v1/notes/page").await["total"],
            i64::from(is_public)
        );
    }
    let response = admin(
        &app,
        &session,
        "PUT",
        &visibility,
        json!({"is_public": false, "content": "Not a visibility change"}),
    )
    .await;
    assert_eq!(response.status(), StatusCode::BAD_REQUEST);
    assert_eq!(
        public(&app, "/api/v1/notes/page").await["items"][0],
        public_fields
    );
    let response = admin(
        &app,
        &session,
        "PUT",
        &format!("/api/v1/content/notes/{id}"),
        note("Hidden again", None, false),
    )
    .await;
    assert_eq!(response.status(), StatusCode::OK);
    assert!(body_json(response).await["image_path"].is_null());
    assert_eq!(public(&app, "/api/v1/notes/page").await["total"], 0);
    let response = admin(
        &app,
        &session,
        "DELETE",
        &format!("/api/v1/content/notes/{id}"),
        json!({}),
    )
    .await;
    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT COUNT(*) FROM wei_yan WHERE type='friend'")
            .fetch_one(&pool)
            .await
            .unwrap(),
        0
    );
}

#[tokio::test]
async fn notes_bad_image_and_shape_are_rejected_without_mutation() {
    let (_directory, app, pool) = setup().await;
    let session = login(&app).await;
    let image = uploaded_image(&app, &session).await;
    for invalid in [
        note("", None, true),
        note(&"界".repeat(1025), None, true),
        note("External", Some("https://example.test/image.png"), true),
        note(
            "Missing",
            Some(&format!("/media/{}.png", "0".repeat(64))),
            true,
        ),
        note("Traversal", Some("/media/../image.png"), true),
        json!({"content":"missing visibility","image_path":null}),
        json!({"content":"missing image field","is_public":true}),
        json!({"content":"forged owner","image_path":null,"is_public":true,"user_id":2}),
    ] {
        let response = admin(&app, &session, "POST", "/api/v1/content/notes", invalid).await;
        assert_eq!(response.status(), StatusCode::BAD_REQUEST);
    }
    sqlx::query("UPDATE resource SET status=0 WHERE path=?")
        .bind(&image)
        .execute(&pool)
        .await
        .unwrap();
    let response = admin(
        &app,
        &session,
        "POST",
        "/api/v1/content/notes",
        note("Inactive image", Some(&image), true),
    )
    .await;
    assert_eq!(response.status(), StatusCode::BAD_REQUEST);
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT COUNT(*) FROM wei_yan")
            .fetch_one(&pool)
            .await
            .unwrap(),
        0
    );
    sqlx::query("INSERT INTO wei_yan(id,user_id,type,content,is_public) VALUES(10,1,'news','Different type',1)").execute(&pool).await.unwrap();
    let response = admin(
        &app,
        &session,
        "PUT",
        "/api/v1/content/notes/10",
        note("Cannot overwrite news", None, true),
    )
    .await;
    assert_eq!(response.status(), StatusCode::NOT_FOUND);
    let response = admin(
        &app,
        &session,
        "PUT",
        "/api/v1/content/notes/10/visibility",
        json!({"is_public": false}),
    )
    .await;
    assert_eq!(response.status(), StatusCode::NOT_FOUND);
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT is_public FROM wei_yan WHERE id=10")
            .fetch_one(&pool)
            .await
            .unwrap(),
        1
    );
    assert_eq!(
        sqlx::query_scalar::<_, String>("SELECT content FROM wei_yan WHERE id=10")
            .fetch_one(&pool)
            .await
            .unwrap(),
        "Different type"
    );
}

async fn create_note_with_key(
    app: &Router,
    session: &AdminSession,
    key: &str,
    value: Value,
) -> Response {
    app.clone()
        .oneshot(
            admin_headers(session, "POST", "/api/v1/content/notes")
                .header("Idempotency-Key", key)
                .body(Body::from(value.to_string()))
                .unwrap(),
        )
        .await
        .unwrap()
}

async fn assert_independent_note_creations(app: &Router, auth: &AdminSession, pool: &SqlitePool) {
    let parallel = note("Concurrent note", None, true);
    let (first, second) = tokio::time::timeout(std::time::Duration::from_secs(10), async {
        tokio::join!(
            create_note_with_key(app, auth, "parallel-note", parallel.clone()),
            create_note_with_key(app, auth, "parallel-note", parallel.clone()),
        )
    })
    .await
    .expect("note receipts must not nest pool checkout");
    assert_eq!(first.status(), StatusCode::OK);
    assert_eq!(second.status(), StatusCode::OK);
    assert_eq!(body_json(first).await["id"], body_json(second).await["id"]);
    for _ in 0..2 {
        assert_eq!(
            admin(app, auth, "POST", "/api/v1/content/notes", parallel.clone())
                .await
                .status(),
            StatusCode::OK,
            "unkeyed posts remain deliberate independent creations"
        );
    }
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT COUNT(*) FROM wei_yan WHERE type='friend'")
            .fetch_one(pool)
            .await
            .unwrap(),
        4
    );
}

#[tokio::test]
async fn note_creation_receipts_recover_lost_responses_without_overwriting_later_edits() {
    let (_directory, app, pool) = setup_with_pool_limit(1).await;
    let auth = login(&app).await;
    let image = uploaded_image(&app, &auth).await;
    let original = note("  One intended note  ", Some(&image), true);
    let first = create_note_with_key(&app, &auth, "original-note", original.clone()).await;
    assert_eq!(first.status(), StatusCode::OK);
    drop(first); // The row committed, but the response never reached the editor.
    let recovered = create_note_with_key(&app, &auth, "original-note", original.clone()).await;
    assert_eq!(recovered.status(), StatusCode::OK);
    let recovered = body_json(recovered).await;
    let id = recovered["id"].as_i64().unwrap();
    assert_eq!(recovered["content"], "One intended note");
    let normalized = note("One intended note", Some(&image), true);
    let replay = create_note_with_key(&app, &auth, "original-note", normalized).await;
    assert_eq!(body_json(replay).await["id"], id);
    assert_eq!(
        admin(
            &app,
            &auth,
            "PUT",
            &format!("/api/v1/content/notes/{id}"),
            note("Edited and hidden", None, false),
        )
        .await
        .status(),
        StatusCode::OK
    );
    let resource: i64 = sqlx::query_scalar("SELECT id FROM resource WHERE path=?")
        .bind(&image)
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(
        admin(
            &app,
            &auth,
            "DELETE",
            &format!("/api/v1/content/resources/{resource}"),
            json!({"path":image}),
        )
        .await
        .status(),
        StatusCode::OK
    );
    let replay = create_note_with_key(&app, &auth, "original-note", original.clone()).await;
    assert_eq!(replay.status(), StatusCode::OK);
    let replay = body_json(replay).await;
    assert_eq!(replay["id"], id);
    assert_eq!(replay["content"], "Edited and hidden");
    assert_eq!(replay["is_public"], 0);
    assert!(replay["image_path"].is_null());
    for changed in [
        note("Different draft", Some(&image), true),
        note("One intended note", None, true),
        note("One intended note", Some(&image), false),
    ] {
        assert_eq!(
            create_note_with_key(&app, &auth, "original-note", changed)
                .await
                .status(),
            StatusCode::CONFLICT
        );
    }
    assert_independent_note_creations(&app, &auth, &pool).await;
    assert_eq!(
        admin(
            &app,
            &auth,
            "DELETE",
            &format!("/api/v1/content/notes/{id}"),
            Value::Null,
        )
        .await
        .status(),
        StatusCode::OK
    );
    let deleted_receipt: Option<i64> =
        sqlx::query_scalar("SELECT note_id FROM note_submission WHERE request_id='original-note'")
            .fetch_one(&pool)
            .await
            .unwrap();
    assert!(deleted_receipt.is_none());
    assert_eq!(
        create_note_with_key(&app, &auth, "original-note", original)
            .await
            .status(),
        StatusCode::CONFLICT
    );
}

#[tokio::test]
async fn note_receipts_validate_keys_and_commit_atomically_then_survive_database_reopen() {
    let (directory, app, pool) = setup().await;
    let auth = login(&app).await;
    let draft = note("Durable note", None, true);
    for key in [String::new(), "has space".to_owned(), "x".repeat(129)] {
        assert_eq!(
            create_note_with_key(&app, &auth, &key, draft.clone())
                .await
                .status(),
            StatusCode::BAD_REQUEST
        );
    }
    let invalid_image = format!("/media/{}.png", "0".repeat(64));
    assert_eq!(
        create_note_with_key(
            &app,
            &auth,
            "durable-note",
            note("Durable note", Some(&invalid_image), true),
        )
        .await
        .status(),
        StatusCode::BAD_REQUEST
    );
    for table in ["note_submission", "wei_yan"] {
        assert_eq!(
            sqlx::query_scalar::<_, i64>(sqlx::AssertSqlSafe(format!(
                "SELECT COUNT(*) FROM {table}"
            )))
            .fetch_one(&pool)
            .await
            .unwrap(),
            0,
            "failed creation must not leave a row or consume its receipt key"
        );
    }
    let response = create_note_with_key(&app, &auth, "durable-note", draft.clone()).await;
    assert_eq!(response.status(), StatusCode::OK);
    let saved = body_json(response).await;
    close_fixture_pool(&pool).await;
    let pool = open_database(&directory.path().join("site.sqlite"))
        .await
        .unwrap();
    let app = router(fixture_state(directory.path(), &pool), None).unwrap();
    let replay = create_note_with_key(&app, &auth, "durable-note", draft).await;
    assert_eq!(replay.status(), StatusCode::OK);
    assert_eq!(body_json(replay).await, saved);
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT COUNT(*) FROM wei_yan WHERE type='friend'")
            .fetch_one(&pool)
            .await
            .unwrap(),
        1
    );
}
