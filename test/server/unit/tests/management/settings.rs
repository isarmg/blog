use super::*;

#[tokio::test]
async fn home_section_targets_are_parsed_before_replacing_the_existing_sections() {
    const MANAGE: &str = "/api/v1/content/home-sections";
    const PUBLIC: &str = "/api/v1/home-sections";
    let (_directory, app, pool) = setup().await;
    let session = login(&app).await;
    sqlx::query("INSERT INTO sort(id,sort_name) VALUES(1,'Category')")
        .execute(&pool)
        .await
        .unwrap();
    let before = public(&app, PUBLIC).await;
    let invalid_title = admin(
        &app,
        &session,
        "PUT",
        MANAGE,
        json!([
            {"title":"Valid section","kind":"latest","sort_id":null,"priority":0,"enabled":true},
            {"title":" \0Invalid ","kind":"recommended","sort_id":null,"priority":1,"enabled":false},
        ]),
    )
    .await;
    let status = invalid_title.status();
    let error = body_json(invalid_title).await;
    let saved = admin(&app, &session, "GET", MANAGE, Value::Null).await;
    assert_eq!(saved.status(), StatusCode::OK);
    assert_eq!(body_json(saved).await, before);
    assert_eq!(status, StatusCode::BAD_REQUEST, "{error}");
    assert_eq!(error["message"], "栏目配置无效");
    for (kind, sort_id) in [
        ("latest", json!(1)),
        ("recommended", json!(1)),
        ("category", Value::Null),
        ("category", json!(999)),
        ("unknown", Value::Null),
    ] {
        let response = admin(
            &app,
            &session,
            "PUT",
            MANAGE,
            json!([{"title":"Section","kind":kind,"sort_id":sort_id,"priority":0,"enabled":true}]),
        )
        .await;
        assert_eq!(response.status(), StatusCode::BAD_REQUEST, "{kind}");
        assert_eq!(public(&app, PUBLIC).await, before);
    }
    let response = admin(
        &app,
        &session,
        "PUT",
        MANAGE,
        json!([
            {"title":" Latest ","kind":"latest","sort_id":null,"priority":0,"enabled":true},
            {"title":"Recommended","kind":"recommended","sort_id":null,"priority":1,"enabled":false},
            {"title":"Selected category","kind":"category","sort_id":1,"priority":2,"enabled":true},
            {"title":"Repeated category","kind":"category","sort_id":1,"priority":2,"enabled":false},
        ]),
    )
    .await;
    assert_eq!(response.status(), StatusCode::OK);
    let sections = body_json(response).await;
    assert_eq!(sections[0]["title"], "Latest");
    assert_eq!(sections[0]["kind"], "latest");
    assert!(sections[0]["sort_id"].is_null());
    assert_eq!(sections[1]["kind"], "recommended");
    assert_eq!(sections[2]["kind"], "category");
    assert_eq!(sections[2]["title"], "Selected category");
    assert_eq!(sections[2]["sort_id"], 1);
    assert_eq!(sections[2]["priority"], 2);
    assert_eq!(sections[3]["title"], "Repeated category");
    assert_eq!(sections[3]["sort_id"], 1);
    assert_eq!(sections[3]["priority"], 2);
    let response = admin(
        &app,
        &session,
        "PUT",
        MANAGE,
        json!([
            {"title":"New category","kind":"category","sort_id":1,"priority":0,"enabled":true},
            {"title":"Missing category","kind":"category","sort_id":999,"priority":1,"enabled":false},
        ]),
    )
    .await;
    assert_eq!(response.status(), StatusCode::BAD_REQUEST);
    assert_eq!(body_json(response).await["message"], "栏目所选分类不存在");
    let response = admin(&app, &session, "GET", MANAGE, Value::Null).await;
    assert_eq!(body_json(response).await, sections);
    let visible = public(&app, PUBLIC).await;
    assert_eq!(visible, json!([sections[0], sections[2]]));
}

#[tokio::test]
async fn link_kinds_are_parsed_at_request_boundaries_before_database_writes() {
    let (_directory, app, pool) = setup().await;
    let session = login(&app).await;
    let photo_class = "📷".repeat(32);
    let link = |kind| {
        let classify = if kind == "lovePhoto" {
            photo_class.as_str()
        } else {
            "group"
        };
        json!({
            "title": kind,
            "classify": classify,
            "cover": null,
            "url": null,
            "introduction": null,
            "link_type": kind,
            "status": true,
        })
    };
    for kind in ["favorites", "friendUrl", "lovePhoto", "funny"] {
        let response = admin(&app, &session, "POST", "/api/v1/content/links", link(kind)).await;
        assert_eq!(response.status(), StatusCode::OK);
        let mut shared = body_json(response).await;
        assert_eq!(shared["link_type"], kind);
        let status = shared.as_object_mut().unwrap().remove("status");
        assert_eq!(status, Some(json!(1)));
        let page = public(&app, &format!("/api/v1/links/page?kind={kind}")).await;
        assert_eq!(page["total"], 1);
        assert_eq!(page["items"][0], shared);
    }
    let all = admin(&app, &session, "GET", "/api/v1/content/links", Value::Null).await;
    assert_eq!(all.status(), StatusCode::OK);
    assert_eq!(body_json(all).await["total"], 4);
    let filter_path = |classify: &str| {
        let query = url::form_urlencoded::Serializer::new(String::new())
            .append_pair("kind", "lovePhoto")
            .append_pair("classify", classify)
            .finish();
        format!("/api/v1/links/page?{query}")
    };
    let filtered = public(&app, &filter_path(&photo_class)).await;
    assert_eq!(filtered["total"], 1);
    assert_eq!(filtered["items"][0]["classify"], photo_class);
    for (classify, expected) in [
        ("a".repeat(100), StatusCode::OK),
        ("a".repeat(101), StatusCode::BAD_REQUEST),
        ("📷".repeat(33), StatusCode::BAD_REQUEST),
    ] {
        let response = admin(&app, &session, "GET", &filter_path(&classify), Value::Null).await;
        assert_eq!(response.status(), expected);
    }
    for path in [
        "/api/v1/links/page?kind=unknown",
        "/api/v1/links/classes?kind=unknown",
        "/api/v1/content/links?kind=unknown",
    ] {
        let response = admin(&app, &session, "GET", path, Value::Null).await;
        assert_eq!(response.status(), StatusCode::BAD_REQUEST, "{path}");
    }
    for (method, path) in [
        ("POST", "/api/v1/content/links"),
        ("PUT", "/api/v1/content/links/1"),
    ] {
        let response = admin(&app, &session, method, path, link("unknown")).await;
        assert_eq!(response.status(), StatusCode::BAD_REQUEST);
    }
    let mut oversized = link("lovePhoto");
    oversized["classify"] = "📷".repeat(33).into();
    let response = admin(&app, &session, "POST", "/api/v1/content/links", oversized).await;
    assert_eq!(response.status(), StatusCode::BAD_REQUEST);
    let rows: Vec<(String, String)> =
        sqlx::query_as("SELECT title,type FROM resource_path ORDER BY id")
            .fetch_all(&pool)
            .await
            .unwrap();
    assert_eq!(rows.len(), 4);
    assert_eq!(rows[0], ("favorites".into(), "favorites".into()));
    sqlx::query(
        "INSERT INTO resource_path(classify,type,status) VALUES
         (NULL,'lovePhoto',1),('','lovePhoto',1),('旅行','lovePhoto',1),(' ','lovePhoto',1),
         (?,'lovePhoto',1),('Hidden','lovePhoto',0),('Other kind','funny',1)",
    )
    .bind(&photo_class)
    .execute(&pool)
    .await
    .unwrap();
    let classes = public(&app, "/api/v1/links/classes").await;
    assert_eq!(
        classes,
        json!([{"classify":photo_class,"count":2},{"classify":" ","count":1},{"classify":"旅行","count":1}]),
    );
}

#[tokio::test]
async fn resource_targets_require_an_absolute_http_address_before_writing() {
    const MANAGE: &str = "/api/v1/content/links";
    const PUBLIC: &str = "/api/v1/links/page?kind=favorites";
    let (_directory, app, pool) = setup().await;
    let session = login(&app).await;
    let link = |address: &str| {
        json!({
            "title":"URL fixture", "classify":null, "cover":null,
            "url":address, "introduction":null, "link_type":"favorites", "status":true,
        })
    };
    let response = admin(&app, &session, "POST", MANAGE, link("https://")).await;
    assert_eq!(response.status(), StatusCode::BAD_REQUEST);
    assert_eq!(body_json(response).await["message"], "资源内容无效");
    let count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM resource_path")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(count, 0);

    let initial = "HTTPS://Example.test/song.mp3?download=1";
    let response = admin(&app, &session, "POST", MANAGE, link(initial)).await;
    assert_eq!(response.status(), StatusCode::OK);
    let created = body_json(response).await;
    assert_eq!(created["url"], initial);
    let id = created["id"].as_i64().unwrap();
    let path = format!("{MANAGE}/{id}");

    let base = "http://example.test/";
    let longest = format!("{base}{}", "x".repeat(2048 - base.len()));
    let oversized = format!("{longest}x");
    for address in [
        "https://[not-an-ip]",
        "https:example.test/page",
        "//example.test/page",
        "ftp://example.test/page",
        oversized.as_str(),
    ] {
        let response = admin(&app, &session, "PUT", &path, link(address)).await;
        assert_eq!(response.status(), StatusCode::BAD_REQUEST, "{address}");
    }
    assert_eq!(public(&app, PUBLIC).await["items"][0]["url"], initial);

    let response = admin(&app, &session, "PUT", &path, link(&longest)).await;
    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(body_json(response).await["url"], longest);
    assert_eq!(public(&app, PUBLIC).await["items"][0]["url"], longest);
}

#[tokio::test]
async fn site_author_name_updates_business_content_but_not_credentials() {
    let (_directory, app, pool) = setup().await;
    let session = login(&app).await;
    let response = admin(&app, &session, "GET", "/api/v1/content/site", json!({})).await;
    assert_eq!(response.status(), StatusCode::OK);
    let mut site = body_json(response).await;
    assert_eq!(site["author_name"], "site-author");
    assert!(site.get("footer").is_none());
    assert_eq!(site.get("web_name"), Some(&serde_json::Value::Null));
    let public_defaults = public(&app, "/api/v1/site").await;
    assert_eq!(public_defaults["web_name"], "blog");
    assert_eq!(public_defaults["web_title"], "相信记录的力量");
    assert_eq!(public_defaults["media"], site["media"]);
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT COUNT(*) FROM web_info")
            .fetch_one(&pool)
            .await
            .unwrap(),
        0,
        "GET must not create a site row"
    );
    site["web_name"] = "My site".into();
    site["author_name"] = "展示作者".into();
    let response = admin(&app, &session, "PUT", "/api/v1/content/site", site.clone()).await;
    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(body_json(response).await["author_name"], "展示作者");
    let response = admin(
        &app,
        &session,
        "POST",
        "/api/v1/content/notes",
        note("Named note", None, true),
    )
    .await;
    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(body_json(response).await["username"], "展示作者");
    sqlx::query("INSERT INTO article(id,user_id,sort_id,label_id,article_title,article_content) VALUES(1,1,1,1,'Named article','Body')").execute(&pool).await.unwrap();
    assert_eq!(
        public(&app, "/api/v1/articles/1").await["username"],
        "展示作者"
    );
    assert!(
        public(&app, "/api/v1/site")
            .await
            .get("author_name")
            .is_none(),
        "public site contract remains unchanged"
    );
    assert!(public(&app, "/api/v1/site").await.get("footer").is_none());
    let mut removed_field = site.clone();
    removed_field["footer"] = "Removed page footer".into();
    assert_eq!(
        admin(&app, &session, "PUT", "/api/v1/content/site", removed_field)
            .await
            .status(),
        StatusCode::BAD_REQUEST
    );
    // Administrator credentials live in shared tables, not this display identity.
    let _fresh_session = self::login(&app).await;
    sqlx::query("INSERT INTO user(id,username) VALUES(2,'reserved-name')")
        .execute(&pool)
        .await
        .unwrap();
    site["author_name"] = "reserved-name".into();
    site["web_name"] = "Must not commit".into();
    let response = admin(&app, &session, "PUT", "/api/v1/content/site", site.clone()).await;
    assert_eq!(response.status(), StatusCode::CONFLICT);
    assert_eq!(public(&app, "/api/v1/site").await["web_name"], "My site");
    for name in [" ".to_owned(), "界".repeat(101)] {
        site["author_name"] = name.into();
        assert_eq!(
            admin(&app, &session, "PUT", "/api/v1/content/site", site.clone())
                .await
                .status(),
            StatusCode::BAD_REQUEST
        );
    }
}

#[tokio::test]
async fn admin_site_reads_the_first_eligible_author_and_checks_stored_media() {
    const VALUE_LIMIT: usize = 4 * 1024 * 1024;
    let (_directory, app, pool) = setup().await;
    let session = login(&app).await;
    let path = "/api/v1/content/site";
    sqlx::raw_sql(
        "UPDATE user SET deleted=1 WHERE id=1;
         INSERT INTO user(id,username,user_type,user_status)
         VALUES(2,'disabled',0,0),(3,NULL,0,1),(4,'later author',0,1);
         INSERT INTO web_info(id,web_name) VALUES(2,'later site'),(1,'first site');",
    )
    .execute(&pool)
    .await
    .unwrap();
    let response = admin(&app, &session, "GET", path, json!({})).await;
    assert_eq!(response.status(), StatusCode::OK);
    let site = body_json(response).await;
    assert_eq!(site["author_name"], "");
    assert_eq!(site["web_name"], "first site");

    // Each stored row fits the SQLite length limit. Their combined HTTP response can exceed it.
    let author_name = "a".repeat(VALUE_LIMIT - 256);
    let notices = "b".repeat(VALUE_LIMIT - 256);
    sqlx::query("UPDATE user SET username=? WHERE id=3")
        .bind(&author_name)
        .execute(&pool)
        .await
        .unwrap();
    sqlx::query("UPDATE web_info SET notices=? WHERE id=1")
        .bind(&notices)
        .execute(&pool)
        .await
        .unwrap();
    let response = admin(&app, &session, "GET", path, json!({})).await;
    assert_eq!(response.status(), StatusCode::OK);
    let bytes = to_bytes(response.into_body(), 2 * VALUE_LIMIT)
        .await
        .unwrap();
    let site: Value = serde_json::from_slice(&bytes).unwrap();
    assert!(
        site["author_name"]
            .as_str()
            .is_some_and(|value| value == author_name)
    );
    assert!(
        site["notices"]
            .as_str()
            .is_some_and(|value| value == notices)
    );

    sqlx::query("UPDATE web_info SET media=? WHERE id=1")
        .bind(r#"{"unknown":null}"#)
        .execute(&pool)
        .await
        .unwrap();
    let response = admin(&app, &session, "GET", path, json!({})).await;
    assert_eq!(response.status(), StatusCode::INTERNAL_SERVER_ERROR);

    sqlx::query("UPDATE user SET user_status=0 WHERE user_type=0")
        .execute(&pool)
        .await
        .unwrap();
    let response = admin(&app, &session, "GET", path, json!({})).await;
    assert_eq!(response.status(), StatusCode::CONFLICT);
    assert_eq!(body_json(response).await["message"], "缺少站点作者账号");
}

#[tokio::test]
async fn site_media_is_explicit_persistent_and_clearable_without_default_assets() {
    let (_directory, app, pool) = setup().await;
    let session = login(&app).await;
    let empty = public(&app, "/api/v1/site").await;
    let keys = [
        "logo",
        "journey_background",
        "journal_background",
        "guestbook_background",
        "love_letter_background",
        "love_moments_cover",
        "love_photos_cover",
        "love_wishes_cover",
        "toolbox_background",
        "toolbox_video",
    ];
    assert_eq!(empty["media"].as_object().unwrap().len(), keys.len());
    for key in keys {
        assert!(empty["media"][key].is_null(), "{key} must be unconfigured");
    }
    let response = admin(&app, &session, "GET", "/api/v1/content/site", json!({})).await;
    let mut site = body_json(response).await;
    site["web_name"] = "Configurable media".into();
    site["background_image"] = " https://images.example.test/home.jpg ".into();
    site["avatar"] = "/media/owner.png".into();
    let mut expected_media = empty["media"].clone();
    for (index, key) in keys.into_iter().enumerate() {
        let url = if key == "toolbox_video" {
            "/media/clip.mp4".to_owned()
        } else {
            format!("https://images.example.test/{index}.jpg?q=a'b&size=(2)")
        };
        site["media"][key] = format!(" {url} ").into();
        expected_media[key] = url.into();
    }
    let text_covers = "https://images.example.test/one.jpg \r\n\r\n /media/two.jpg";
    let json_covers = r#"[ "/media/\u006fne.jpg", " /media/two.jpg " ]"#;
    for covers in [text_covers, json_covers] {
        site["random_cover"] = format!("\u{3000}{covers}\t").into();
        let response = admin(&app, &session, "PUT", "/api/v1/content/site", site).await;
        assert_eq!(response.status(), StatusCode::OK);
        site = body_json(response).await;
        assert_eq!(site["random_cover"], covers);
        let public_site = public(&app, "/api/v1/site").await;
        assert_eq!(public_site["media"], site["media"]);
        assert_eq!(public_site["random_cover"], covers);
    }
    let saved = site;
    assert_eq!(
        saved["background_image"],
        "https://images.example.test/home.jpg"
    );
    assert_eq!(saved["media"], expected_media);
    let (persisted, status): (String, i64) = sqlx::query_as("SELECT media,status FROM web_info")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(
        serde_json::from_str::<Value>(&persisted).unwrap(),
        saved["media"]
    );
    let response = admin(&app, &session, "GET", "/api/v1/content/site", json!({})).await;
    assert_eq!(body_json(response).await["media"], saved["media"]);

    assert_eq!(status, 1);
    sqlx::raw_sql(
        "UPDATE web_info SET id=9,footer='kept',status=0;
         INSERT INTO web_info(id,web_name) VALUES(10,'other')",
    )
    .execute(&pool)
    .await
    .unwrap();

    let mut cleared = saved;
    cleared["background_image"] = " ".into();
    cleared["avatar"] = "".into();
    cleared["random_cover"] = Value::Null;
    for key in keys {
        cleared["media"][key] = "  ".into();
    }
    let response = admin(&app, &session, "PUT", "/api/v1/content/site", cleared).await;
    assert_eq!(response.status(), StatusCode::OK);
    let cleared = body_json(response).await;
    assert!(cleared["background_image"].is_null());
    assert!(cleared["avatar"].is_null());
    assert!(cleared["random_cover"].is_null());
    assert_eq!(cleared["media"], empty["media"]);
    assert_eq!(public(&app, "/api/v1/site").await["media"], empty["media"]);
    let rows: Vec<(i64, String, Option<String>, Option<i64>)> =
        sqlx::query_as("SELECT id,web_name,footer,status FROM web_info ORDER BY id")
            .fetch_all(&pool)
            .await
            .unwrap();
    assert_eq!(
        rows,
        [
            (9, "Configurable media".into(), Some("kept".into()), Some(0)),
            (10, "other".into(), None, None)
        ]
    );
}

#[tokio::test]
async fn site_media_rejects_invalid_shapes_and_urls_before_mutating_saved_state() {
    let (_directory, app, pool) = setup().await;
    let session = login(&app).await;
    let response = admin(&app, &session, "GET", "/api/v1/content/site", json!({})).await;
    let mut original = body_json(response).await;
    original["web_name"] = "Kept".into();
    let response = admin(
        &app,
        &session,
        "PUT",
        "/api/v1/content/site",
        original.clone(),
    )
    .await;
    assert_eq!(response.status(), StatusCode::OK);
    let mut bad = original.clone();
    bad["author_name"] = "Must not commit".into();
    bad["web_name"] = "Must not commit".into();
    let mut invalid = Vec::new();
    let mut missing = bad.clone();
    missing.as_object_mut().unwrap().remove("media");
    invalid.push(missing);
    for media in [
        Value::Null,
        json!([]),
        json!({"unknown":null}),
        json!({"logo":12}),
    ] {
        let mut input = bad.clone();
        input["media"] = media;
        invalid.push(input);
    }
    for url in [
        "javascript:alert(1)".to_owned(),
        "data:image/png;base64,AAAA".to_owned(),
        "//images.example.test/logo.jpg".to_owned(),
        "/\\images.example.test/logo.jpg".to_owned(),
        "images/logo.jpg".to_owned(),
        "http:relative.jpg".to_owned(),
        "https://".to_owned(),
        "https://images.example.test/\nlogo.jpg".to_owned(),
        "https://images.example.test/\0logo.jpg".to_owned(),
        format!("https://images.example.test/{}", "x".repeat(2048)),
    ] {
        let mut input = bad.clone();
        input["media"]["toolbox_video"] = json!(url);
        invalid.push(input);
    }
    for key in original["media"].as_object().unwrap().keys() {
        let mut input = bad.clone();
        input["media"][key] = "javascript:alert(1)".into();
        invalid.push(input);
    }
    for key in ["avatar", "background_image"] {
        let mut input = bad.clone();
        input[key] = "javascript:alert(1)".into();
        invalid.push(input);
    }
    for covers in [
        "[\"/image.jpg\",\"javascript:alert(1)\"]",
        "[\"/image.jpg\",12]",
        "https://images.example.test/one.jpg\n//other.example.test/two.jpg",
    ] {
        let mut input = bad.clone();
        input["random_cover"] = covers.into();
        invalid.push(input);
    }
    for input in invalid {
        let response = admin(&app, &session, "PUT", "/api/v1/content/site", input.clone()).await;
        assert_eq!(response.status(), StatusCode::BAD_REQUEST, "{input}");
    }
    let response = admin(&app, &session, "GET", "/api/v1/content/site", json!({})).await;
    assert_eq!(body_json(response).await, original);
    assert_eq!(
        sqlx::query_scalar::<_, String>("SELECT username FROM user WHERE user_type=0")
            .fetch_one(&pool)
            .await
            .unwrap(),
        "site-author"
    );
}
