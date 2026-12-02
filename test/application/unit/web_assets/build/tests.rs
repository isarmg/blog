use super::*;

#[test]
fn generated_cache_policy_requires_a_fingerprinted_vite_manifest_entry() {
    let input = tempfile::tempdir().unwrap();
    fs::create_dir(input.path().join(".vite")).unwrap();
    fs::create_dir(input.path().join("assets")).unwrap();
    fs::write(
        input.path().join(VITE_MANIFEST),
        br#"{
        "index.html": {
            "file": "assets/index-abc-D_12.js",
            "css": ["assets/index-ABCDEFGH.css"],
            "assets": ["assets/font-12345678.woff2", "assets/fixed.json"]
        }
    }"#,
    )
    .unwrap();
    let cases = [
        ("assets/index-abc-D_12.js", true),
        ("assets/index-ABCDEFGH.css", true),
        ("assets/font-12345678.woff2", true),
        ("assets/fixed.json", false),
        ("assets/unlisted-12345678.js", false),
        ("index.html", false),
    ];
    for (name, _) in cases {
        fs::write(input.path().join(name), "fixture").unwrap();
    }
    let output = tempfile::tempdir().unwrap();
    generate_at(input.path(), output.path(), "web.rs").unwrap();
    let declarations = fs::read_to_string(output.path().join("web.rs")).unwrap();
    for (name, immutable) in cases {
        let declaration = declarations
            .lines()
            .find(|line| line.contains(&format!("path: {name:?},")))
            .unwrap();
        assert!(
            declaration.ends_with(&format!("immutable: {immutable} }},")),
            "{declaration}"
        );
    }
}
