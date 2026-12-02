use super::*;
use anyhow::Result;
use std::fs;

#[test]
fn source_read_errors_preserve_their_operation_and_source() -> Result<()> {
    let directory = tempfile::tempdir()?;
    let missing = directory.path().join("missing.json");
    let error = read(&missing).unwrap_err();
    let InventoryError::Read { path, source } = error else {
        panic!("missing source should report the read operation");
    };
    assert_eq!(path, missing);
    assert_eq!(source.kind(), io::ErrorKind::NotFound);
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
fn frontend_receipt_covers_local_sources_licenses_and_vendor() -> Result<()> {
    let directory = tempfile::tempdir()?;
    let root = directory.path();
    for name in [
        "blog-assets.json",
        "Cargo.lock",
        "src/tools/assets/LICENSE",
        "src/web/assets/fonts/OFL.txt",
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
    assert_eq!(
        before["web_inputs"]["assets/fonts/OFL.txt"],
        sha(b"src/web/assets/fonts/OFL.txt")
    );
    assert_eq!(
        before["builder_inputs"]["src/tools/assets/LICENSE"],
        sha(b"src/tools/assets/LICENSE")
    );
    assert_eq!(before["builder_inputs"]["Cargo.lock"], sha(b"Cargo.lock"));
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
    fs::remove_file(root.join("src/web/package-lock.json"))?;
    assert!(matches!(
        snapshot(root),
        Err(InventoryError::MissingWebLock)
    ));
    Ok(())
}
