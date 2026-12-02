use super::*;
use anyhow::Result;
use std::fs;

#[test]
fn exact_bytes_and_unlisted_outputs_are_checked() {
    let temp = tempfile::tempdir().unwrap();
    fs::write(temp.path().join("index.html"), b"<p>hello</p>").unwrap();
    let inventory = AssetManifest {
        format: "blog-browser-assets-v1".into(),
        files: vec![AssetRecord {
            path: "index.html".into(),
            content_type: "text/html; charset=utf-8".into(),
            size: 12,
            sha256: digest(b"<p>hello</p>"),
        }],
    };
    verify_assets(&inventory, temp.path(), b"prefix<p>hello</p>suffix").unwrap();
    assert!(verify_assets(&inventory, temp.path(), b"another executable").is_err());
    fs::write(temp.path().join("extra.js"), b"unrecorded").unwrap();
    assert!(verify_assets(&inventory, temp.path(), b"<p>hello</p>").is_err());
}
#[test]
fn self_consistent_receipt_cannot_replace_the_identity_embedded_in_binary() -> Result<()> {
    let temp = tempfile::tempdir()?;
    let dist = temp.path().join("dist");
    fs::create_dir(&dist)?;
    fs::write(dist.join("index.html"), "hello")?;
    let inventory = AssetManifest {
        format: "blog-browser-assets-v1".into(),
        files: vec![AssetRecord {
            path: "index.html".into(),
            content_type: "text/html; charset=utf-8".into(),
            size: 5,
            sha256: digest(b"hello"),
        }],
    };
    let inventory_bytes = serde_json::to_vec(&inventory)?;
    let identity = BuildIdentity {
        format: "blog-build-v1".into(),
        product: "blog".into(),
        version: "1.0.1".into(),
        source_revision: "a".repeat(40),
        target: TARGET.into(),
        web_assets_sha256: digest(&inventory_bytes),
        source_dirty: Some(true),
        source_tree_sha256: Some("b".repeat(64)),
        build_mode: BuildMode::Candidate,
        schema_sha256: "d".repeat(64),
        application_source_sha256: "e".repeat(64),
    };
    let identity_bytes = serde_json::to_vec(&identity)?;
    let binary_bytes = [
        b"hello".as_slice(),
        inventory_bytes.as_slice(),
        digest(&inventory_bytes).as_bytes(),
        identity_bytes.as_slice(),
        digest(&identity_bytes).as_bytes(),
    ]
    .concat();
    let binary = temp.path().join("blog");
    let receipt_path = temp.path().join("blog.blog-assets.json");
    fs::write(&binary, &binary_bytes)?;
    fs::write(temp.path().join("blog-web-assets.json"), &inventory_bytes)?;
    fs::write(
        temp.path().join("blog-build-identity.json"),
        &identity_bytes,
    )?;
    let stamp = SourceStamp {
        source_revision: identity.source_revision,
        source_dirty: identity.source_dirty.unwrap(),
        source_tree_sha256: identity.source_tree_sha256.unwrap(),
    };
    let mut receipt = read_compiled(
        temp.path(),
        &binary,
        &dist,
        "blog",
        &stamp.source_revision,
        &stamp,
        BuildMode::Candidate,
    )?;
    fs::write(&receipt_path, serde_json::to_vec(&receipt)?)?;
    verify(&binary, &dist, &receipt_path)?;
    receipt.identity.source_tree_sha256 = Some("c".repeat(64));
    receipt.identity_sha256 = digest(&serde_json::to_vec(&receipt.identity)?);
    fs::write(&receipt_path, serde_json::to_vec(&receipt)?)?;
    assert!(verify(&binary, &dist, &receipt_path).is_err());
    Ok(())
}
#[test]
fn receipt_cannot_hide_unknown_fields_or_cross_project_paths() {
    assert!(
        serde_json::from_str::<AssetManifest>(
            r#"{"format":"blog-browser-assets-v1","files":[],"extra":true}"#
        )
        .is_err()
    );
    for invalid in [".", "../other", "/tmp/other"] {
        assert!(path(Path::new("/tmp/test"), invalid).is_err());
    }
}

#[test]
fn checks_receipt_version_components_and_suffix() {
    for version in ["3.1.6", "3.1.6-rc.1", "3.1.6+build-123", "0.0.0"] {
        assert!(valid_version(version), "{version}");
    }
    for version in [
        "3.1",
        "3.1.6.0",
        "3..6",
        "3.1.6-",
        "3.1.6+",
        "3.1.6+build_123",
        "３.1.6",
        "3.1.6\n",
    ] {
        assert!(!valid_version(version), "{version:?}");
    }
}
