use super::*;
use anyhow::Result;

#[test]
fn native_receipt_publication_replaces_bytes_and_keeps_io_failure_stage() -> Result<()> {
    let directory = tempfile::tempdir()?;
    let destination = directory.path().join("receipt.json");
    publish_bytes(&destination, b"first")?;
    publish_bytes(&destination, b"second")?;
    assert_eq!(fs::read(&destination)?, b"second");
    assert_eq!(
        fs::read_dir(directory.path())?
            .try_fold(0_usize, |count, entry| entry.map(|_| count + 1))?,
        1
    );
    let missing = directory.path().join("missing/receipt.json");
    let error = publish_bytes(&missing, b"data").unwrap_err();
    let NativeBuildError::StageReceipt { path, source } = error else {
        panic!("missing destination parent should report staging failure");
    };
    assert_eq!(path, directory.path().join("missing"));
    assert_eq!(source.kind(), io::ErrorKind::NotFound);
    assert!(matches!(
        validate_destination(directory.path()),
        Err(NativeBuildError::UnsafeDestination(_))
    ));
    Ok(())
}

#[cfg(unix)]
#[test]
fn native_receipt_directory_is_private_independently_of_umask() {
    use std::os::unix::fs::PermissionsExt;
    let receipt = private_receipt_directory().unwrap();
    assert_eq!(
        fs::metadata(receipt.path()).unwrap().permissions().mode() & 0o777,
        0o700
    );
}

#[test]
fn native_metadata_export_requires_physical_ancestors() -> Result<()> {
    let fixture = tempfile::tempdir()?;
    let root = fixture.path();
    let receipt_dir = root.join("receipt");
    fs::create_dir_all(receipt_dir.join("nested"))?;
    fs::write(receipt_dir.join("nested/data.json"), b"metadata")?;

    let export = root.join("new/export");
    export_metadata(&receipt_dir, &export)?;
    assert_eq!(fs::read(export.join("nested/data.json"))?, b"metadata");

    let blocked = root.join("blocked");
    fs::write(&blocked, b"not a directory")?;
    let output = blocked.join("export");
    assert!(matches!(
        export_metadata(&receipt_dir, &output),
        Err(NativeBuildError::InspectDestination { path, source })
            if path == output && source.kind() == io::ErrorKind::NotADirectory
    ));

    let redirected = root.join("redirected");
    let external = root.join("external");
    fs::create_dir(&redirected)?;
    fs::create_dir(&external)?;
    let symlink = redirected.join("nested");
    std::os::unix::fs::symlink(&external, &symlink)?;
    assert!(matches!(
        export_metadata(&receipt_dir, &redirected),
        Err(NativeBuildError::Inventory(crate::inventory::InventoryError::InspectPath { path, .. }))
            if path == symlink
    ));
    assert!(!external.join("data.json").exists());
    Ok(())
}
