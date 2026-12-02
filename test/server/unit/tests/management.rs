use super::*;
use serde_json::{Value, json};

#[path = "commit_responses.rs"]
mod commit_responses;

#[path = "management/authorization.rs"]
mod authorization_cases;

#[path = "management/publishing.rs"]
mod publishing_cases;

#[path = "management/settings.rs"]
mod settings_cases;

#[path = "management/notes.rs"]
mod notes_cases;

#[path = "management/letter.rs"]
mod letter_cases;

async fn public(app: &Router, path: &str) -> Value {
    let response = app
        .clone()
        .oneshot(Request::builder().uri(path).body(Body::empty()).unwrap())
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK, "{path}");
    body_json(response).await
}

async fn uploaded_image(app: &Router, session: &AdminSession) -> String {
    let response = app
        .clone()
        .oneshot(
            session
                .request("POST", "/api/v1/content/upload")
                .header(header::CONTENT_TYPE, "image/png")
                .header("x-file-name", "note.png")
                .body(Body::from(b"\x89PNG\r\n\x1a\nfixture".to_vec()))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    body_json(response).await["path"]
        .as_str()
        .unwrap()
        .to_owned()
}

fn note(content: &str, image: Option<&str>, visible: bool) -> Value {
    json!({"content":content,"image_path":image,"is_public":visible})
}

fn letter(visible: bool) -> Value {
    json!({"recipient":"Partner","sender":"Owner","content":"First line\nSecond line <literal>","is_public":visible})
}
