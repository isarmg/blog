use super::*;

fn details(visible: bool) -> serde_json::Value {
    serde_json::json!({
        "bg_cover":null, "man_cover":null, "woman_cover":null,
        "man_name":"Owner", "woman_name":"Partner", "timing":"2026-10-01",
        "countdown_title":null, "countdown_time":null, "family_info":"Our home", "status":visible
    })
}

async fn public_home(app: &Router) -> serde_json::Value {
    let response = app
        .clone()
        .oneshot(
            Request::builder()
                .uri("/api/v1/family")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    body_json(response).await
}

async fn assert_family_requires_login(app: &Router) {
    for (method, path) in [
        ("GET", "/api/v1/content/family"),
        ("POST", "/api/v1/content/family"),
        ("PUT", "/api/v1/content/family/2"),
        ("DELETE", "/api/v1/content/family/2"),
    ] {
        let response = app
            .clone()
            .oneshot(
                Request::builder()
                    .method(method)
                    .uri(path)
                    .header(header::CONTENT_TYPE, "application/json")
                    .body(Body::from(details(true).to_string()))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(
            response.status(),
            StatusCode::UNAUTHORIZED,
            "{method} {path}"
        );
    }
}

#[tokio::test]
async fn family_is_admin_owned_and_other_authors_stay_isolated() {
    let (_directory, app, pool) = setup().await;
    sqlx::query("INSERT INTO user(id,username,user_type,user_status) VALUES(2,'other-author',2,1)")
        .execute(&pool)
        .await
        .unwrap();
    sqlx::query("INSERT INTO family(id,user_id,man_name,woman_name,status) VALUES(2,1,'Current','Partner',1),(3,2,'Other','Partner',1)")
        .execute(&pool).await.unwrap();
    let home = public_home(&app).await;
    assert_eq!(home.as_array().unwrap().len(), 1);
    assert_eq!(home[0]["id"], 2);
    assert!(home[0].get("like_count").is_none());

    assert_family_requires_login(&app).await;
    let session = login(&app).await;
    let response = admin(
        &app,
        &session,
        "GET",
        "/api/v1/content/family",
        serde_json::json!({}),
    )
    .await;
    assert_eq!(response.status(), StatusCode::OK);
    let homes = body_json(response).await;
    assert_eq!(homes.as_array().unwrap().len(), 1);
    let mut expected = home[0].clone();
    assert!(expected.get("status").is_none());
    expected["status"] = 1.into();
    assert_eq!(homes[0], expected);
    for id in [1, 3] {
        for method in ["PUT", "DELETE"] {
            let response = admin(
                &app,
                &session,
                method,
                &format!("/api/v1/content/family/{id}"),
                details(true),
            )
            .await;
            assert_eq!(response.status(), StatusCode::NOT_FOUND, "{method} {id}");
        }
    }
    let home_path = "/api/v1/content/family/2";
    let response = admin(&app, &session, "PUT", home_path, details(false)).await;
    assert_eq!(response.status(), StatusCode::OK);
    let mut updated = details(false);
    updated["id"] = 2.into();
    updated["status"] = 0.into();
    assert_eq!(body_json(response).await, updated);
    assert_eq!(public_home(&app).await, serde_json::json!([]));
    let response = admin(
        &app,
        &session,
        "POST",
        "/api/v1/content/family",
        details(true),
    )
    .await;
    assert_eq!(response.status(), StatusCode::CONFLICT);
    let response = admin(&app, &session, "DELETE", home_path, serde_json::json!({})).await;
    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(public_home(&app).await, serde_json::json!([]));
    let response = admin(
        &app,
        &session,
        "GET",
        "/api/v1/content/family",
        serde_json::json!({}),
    )
    .await;
    assert_eq!(body_json(response).await, serde_json::json!([]));
    let retained: Vec<(i64, Option<i64>, String)> =
        sqlx::query_as("SELECT id,user_id,man_name FROM family ORDER BY id")
            .fetch_all(&pool)
            .await
            .unwrap();
    assert_eq!(retained, vec![(3, Some(2), "Other".into())]);
    let mut forged = details(true);
    forged["user_id"] = 2.into();
    let response = admin(&app, &session, "POST", "/api/v1/content/family", forged).await;
    assert_eq!(response.status(), StatusCode::BAD_REQUEST);
    let response = admin(
        &app,
        &session,
        "POST",
        "/api/v1/content/family",
        details(true),
    )
    .await;
    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(public_home(&app).await.as_array().unwrap().len(), 1);
}

#[tokio::test]
async fn family_cover_addresses_reject_controls_without_mutating_profiles() {
    const MANAGE: &str = "/api/v1/content/family";
    let (_directory, app, pool) = setup().await;
    let session = login(&app).await;

    let mut input = details(true);
    input["bg_cover"] = "/media/family\0.png".into();
    let response = admin(&app, &session, "POST", MANAGE, input.clone()).await;
    assert_eq!(response.status(), StatusCode::BAD_REQUEST);
    assert_eq!(body_json(response).await["message"], "恋爱笔记内容无效");
    let count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM family")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(count, 0);

    let covers = [
        ("bg_cover", "/media/family.png"),
        ("man_cover", "http://images.example.test/first.png"),
        ("woman_cover", "https://images.example.test/second.png"),
    ];
    for (field, address) in covers {
        input[field] = address.into();
    }
    let response = admin(&app, &session, "POST", MANAGE, input.clone()).await;
    assert_eq!(response.status(), StatusCode::OK);
    let created = body_json(response).await;
    for (field, address) in covers {
        assert_eq!(created[field], address);
    }

    input["woman_cover"] = "https://images.example.test/family\n.png".into();
    let id = created["id"].as_i64().unwrap();
    let response = admin(&app, &session, "PUT", &format!("{MANAGE}/{id}"), input).await;
    assert_eq!(response.status(), StatusCode::BAD_REQUEST);
    assert_eq!(body_json(response).await["message"], "恋爱笔记内容无效");

    let response = admin(&app, &session, "GET", MANAGE, serde_json::Value::Null).await;
    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(body_json(response).await, serde_json::json!([created]));
}

#[tokio::test]
async fn concurrent_family_creation_only_creates_one_home() {
    let (_directory, app, pool) = setup().await;
    let session = login(&app).await;
    let (first, second) = tokio::join!(
        admin(
            &app,
            &session,
            "POST",
            "/api/v1/content/family",
            details(true)
        ),
        admin(
            &app,
            &session,
            "POST",
            "/api/v1/content/family",
            details(true)
        ),
    );
    assert!(matches!(
        (first.status(), second.status()),
        (StatusCode::OK, StatusCode::CONFLICT) | (StatusCode::CONFLICT, StatusCode::OK)
    ));
    let homes: Vec<i64> = sqlx::query_scalar("SELECT user_id FROM family")
        .fetch_all(&pool)
        .await
        .unwrap();
    assert_eq!(homes, vec![1]);
    let home = public_home(&app).await;
    assert_eq!(home.as_array().unwrap().len(), 1);
    assert_eq!(home[0]["man_name"], "Owner");
    let mut expected = home[0].clone();
    expected["status"] = 1.into();
    let created = if first.status() == StatusCode::OK {
        first
    } else {
        second
    };
    assert_eq!(body_json(created).await, expected);
}

#[tokio::test]
async fn duplicate_family_owners_are_rejected_without_rewriting_state() {
    let (directory, _app, pool) = setup().await;
    sqlx::query("INSERT INTO family(user_id,man_name,woman_name,status) VALUES(1,'First','Partner',1),(1,'Second','Partner',1)")
        .execute(&pool).await.unwrap();
    close_fixture_pool(&pool).await;
    let database = directory.path().join("site.sqlite");
    let before = std::fs::read(&database).unwrap();
    assert!(
        validate_existing_database(&database, database.parent().unwrap())
            .await
            .is_err()
    );
    assert_eq!(std::fs::read(&database).unwrap(), before);
}
