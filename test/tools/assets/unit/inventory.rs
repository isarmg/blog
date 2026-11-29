use super::*;
use anyhow::Result;
use std::fs;

#[test]
fn source_read_and_receipt_errors_preserve_their_operation_and_source() -> Result<()> {
    let directory = tempfile::tempdir()?;
    let missing = directory.path().join("missing.json");
    let error = read(&missing).unwrap_err();
    let InventoryError::Read { path, source } = error else {
        panic!("missing source should report the read operation");
    };
    assert_eq!(path, missing);
    assert_eq!(source.kind(), io::ErrorKind::NotFound);
    let malformed = directory.path().join("ORIGIN.json");
    fs::write(&malformed, b"{")?;
    assert!(matches!(
        maintained_source(directory.path(), directory.path()),
        Err(InventoryError::Receipt { path, source }) if path == malformed && source.is_eof()
    ));
    Ok(())
}

#[test]
fn maintained_sources_allow_edits_but_preserve_original_evidence_and_license() -> Result<()> {
    let root = tempfile::tempdir()?;
    let directory = root.path().join("src/interface");
    fs::create_dir_all(&directory)?;
    fs::create_dir_all(root.path().join("compliance"))?;
    fs::write(directory.join("LICENSE"), "Original copyright")?;
    let original = serde_json::to_vec(&json!({"package":"original-ui","version":"1.0.0",
        "files":{"LICENSE":sha(b"Original copyright")}}))?;
    fs::write(root.path().join("compliance/original.json"), &original)?;
    fs::write(
        root.path().join("compliance/original.tar.gz"),
        b"Original archive",
    )?;
    let origin = json!({"format":1,"ownership":"repository-maintained","package":"blog-interface",
        "changes":[{"description":"Local integration"}],"upstream":{"package":"original-ui","version":"1.0.0",
        "receipt":"compliance/original.json","receipt_sha256":sha(&original),
        "archive":"compliance/original.tar.gz","archive_sha256":sha(b"Original archive")}});
    fs::write(directory.join("ORIGIN.json"), serde_json::to_vec(&origin)?)?;
    maintained_source(root.path(), &directory)?;
    fs::write(
        directory.join("implementation.rs"),
        "Locally maintained implementation",
    )?;
    maintained_source(root.path(), &directory)?;
    fs::write(
        root.path().join("compliance/original.tar.gz"),
        "Changed archive",
    )?;
    assert!(maintained_source(root.path(), &directory).is_err());
    fs::write(
        root.path().join("compliance/original.tar.gz"),
        b"Original archive",
    )?;
    fs::write(directory.join("LICENSE"), "Changed copyright")?;
    assert!(maintained_source(root.path(), &directory).is_err());
    Ok(())
}

#[test]
fn paths_cannot_escape() {
    for name in ["", "/etc/passwd", "../file", "a/../file", "a\\b"] {
        assert!(relative(Path::new(name)).is_err());
    }
}

#[test]
fn source_names_cannot_alias_directory_separators_in_receipts() -> Result<()> {
    let directory = tempfile::tempdir()?;
    fs::create_dir(directory.path().join("a"))?;
    fs::write(directory.path().join("a/b"), "nested input")?;
    fs::write(directory.path().join("a\\b"), "different input")?;
    assert!(files(directory.path()).is_err());
    Ok(())
}
#[cfg(unix)]
#[test]
fn links_are_not_build_inputs() -> Result<()> {
    let dir = tempfile::tempdir()?;
    fs::write(dir.path().join("real"), "x")?;
    std::os::unix::fs::symlink("real", dir.path().join("link"))?;
    assert!(files(dir.path()).is_err());
    Ok(())
}

#[test]
fn frontend_receipt_covers_authored_sources_and_vendor_without_generated_files() -> Result<()> {
    let directory = tempfile::tempdir()?;
    let root = directory.path();
    for name in [
        "src/web/package-lock.json",
        "src/web/src/App.tsx",
        "src/web/dist/index.html",
        "src/web/node_modules/example/index.js",
        "vendor/example-1.0.0/native.c",
    ] {
        let path = root.join(name);
        fs::create_dir_all(path.parent().unwrap())?;
        fs::write(path, name)?;
    }
    let before = snapshot(root)?;
    assert_eq!(
        before["web_inputs"]["src/App.tsx"],
        sha(b"src/web/src/App.tsx")
    );
    assert!(before["web_inputs"].get("dist/index.html").is_none());
    assert!(
        before["web_inputs"]
            .get("node_modules/example/index.js")
            .is_none()
    );
    assert_eq!(
        before["verification_inputs"]["vendor/example-1.0.0/native.c"],
        sha(b"vendor/example-1.0.0/native.c")
    );
    fs::write(root.join("src/web/src/App.tsx"), "changed React source")?;
    assert_ne!(snapshot(root)?, before);
    Ok(())
}
