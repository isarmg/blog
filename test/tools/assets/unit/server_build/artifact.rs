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
