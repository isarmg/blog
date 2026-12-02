use super::*;
use anyhow::Result;

#[test]
fn compiled_builder_binds_every_source_file() -> Result<()> {
    let package = Path::new(env!("CARGO_MANIFEST_DIR"));
    let repository = package
        .parent()
        .and_then(Path::parent)
        .and_then(Path::parent)
        .unwrap();
    let compiled = compiled_inputs()
        .into_iter()
        .map(|(name, digest)| (name.to_owned(), digest))
        .collect::<inventory::Files>();
    for path in inventory::walk(&package.join("src"))? {
        let name = inventory::relative(path.strip_prefix(repository)?)?;
        assert_eq!(
            compiled.get(&name),
            Some(&inventory::sha(&inventory::read(&path)?)),
            "Builder implementation is missing from compiled provenance: {name}",
        );
    }
    Ok(())
}

#[test]
fn existing_distribution_requires_provenance_and_still_checks_each_file() -> Result<()> {
    let fixture = tempfile::tempdir()?;
    let dist = fixture.path().join("dist");
    validate_generated(&dist)?;
    fs::create_dir(&dist)?;
    validate_generated(&dist)?;

    // A directory with only a skipped entry is still nonempty.
    fs::create_dir(dist.join(".git"))?;
    assert!(matches!(
        validate_generated(&dist),
        Err(PublishError::MissingProvenance(path)) if path == dist
    ));

    fs::create_dir(dist.join("assets"))?;
    fs::write(dist.join("assets/blog-assets.json"), "{}")?;
    validate_generated(&dist)?;

    let oversized = dist.join("oversized");
    fs::File::create(&oversized)?.set_len(inventory::MAX_FILE + 1)?;
    assert!(matches!(
        validate_generated(&dist),
        Err(PublishError::Source(inventory::InventoryError::Read { path, .. }))
            if path == oversized
    ));
    Ok(())
}

#[test]
fn failed_publish_preserves_previous_distribution() -> Result<()> {
    let dir = tempfile::tempdir()?;
    for name in ["dist", "backups"] {
        fs::create_dir(dir.path().join(name))?;
    }
    fs::write(dir.path().join("dist/old"), "old dist")?;
    fs::write(dir.path().join("dist/blog-assets.json"), "{}")?;
    let receipt = dir.path().join("receipt.json");
    let owner = BuildLock::acquire(dir.path())?;
    let result = publish_distribution(
        &owner,
        &dir.path().join("dist"),
        &dir.path().join("missing-dist"),
        &dir.path().join("backups"),
        Some((&receipt, b"new receipt")),
    );
    assert!(result.is_err());
    assert_eq!(fs::read_to_string(dir.path().join("dist/old"))?, "old dist");
    assert!(!receipt.exists());
    assert_eq!(fs::read_dir(dir.path())?.count(), 3);
    Ok(())
}

fn publication_fixture() -> Result<tempfile::TempDir> {
    let dir = tempfile::tempdir()?;
    for name in ["dist", "stage-dist", "backups"] {
        let path = dir.path().join(name);
        fs::create_dir(&path)?;
        if name != "backups" {
            fs::write(path.join("contents"), name)?;
            fs::write(path.join("blog-assets.json"), "{}")?;
        }
    }
    Ok(dir)
}

#[test]
fn receipt_collision_preserves_previous_distribution_and_existing_receipt() -> Result<()> {
    let dir = publication_fixture()?;
    let root = dir.path();
    let receipt = root.join("receipt.json");
    // This models another producer creating the receipt after the build's
    // early check but before the final create-new publication.
    fs::write(&receipt, "another producer's receipt")?;
    let owner = BuildLock::acquire(root)?;
    let result = publish_distribution(
        &owner,
        &root.join("dist"),
        &root.join("stage-dist"),
        &root.join("backups"),
        Some((&receipt, b"new receipt")),
    );
    assert!(result.is_err());
    for name in ["dist", "stage-dist"] {
        assert_eq!(fs::read_to_string(root.join(name).join("contents"))?, name);
    }
    assert_eq!(fs::read_to_string(&receipt)?, "another producer's receipt");
    drop(result);
    assert_eq!(fs::read_dir(root)?.count(), 5);
    Ok(())
}

#[test]
fn successful_publication_includes_complete_private_receipt() -> Result<()> {
    let dir = publication_fixture()?;
    let root = dir.path();
    let receipt = root.join("receipt.json");
    let owner = BuildLock::acquire(root)?;
    publish_distribution(
        &owner,
        &root.join("dist"),
        &root.join("stage-dist"),
        &root.join("backups"),
        Some((&receipt, b"complete receipt\n")),
    )?;
    assert_eq!(
        fs::read_to_string(root.join("dist/contents"))?,
        "stage-dist"
    );
    assert_eq!(fs::read(&receipt)?, b"complete receipt\n");
    #[cfg(unix)]
    {
        use std::os::unix::fs::{MetadataExt, PermissionsExt};
        let metadata = fs::metadata(receipt)?;
        assert_eq!(metadata.permissions().mode() & 0o777, 0o600);
        assert_eq!(metadata.nlink(), 1);
    }
    Ok(())
}

#[test]
fn receipt_cannot_overlap_output_directories_through_path_aliases() -> Result<()> {
    let dir = publication_fixture()?;
    let root = dir.path();
    for relative in ["dist/receipt.json", "backups/../dist/receipt.json", "dist"] {
        let receipt = root.join(relative);
        assert!(
            receipt_destination(&receipt, &root.join("dist")).is_err(),
            "{relative}"
        );
        assert_eq!(fs::read_to_string(root.join("dist/contents"))?, "dist");
    }
    Ok(())
}

#[test]
fn a_competing_producer_cannot_enter_build_or_replace_an_owned_distribution() -> Result<()> {
    use std::sync::mpsc;

    let fixture = publication_fixture()?;
    let root = fixture.path();
    let contents = root.join("dist/contents");
    fs::write(&contents, "old generation")?;
    fs::write(root.join("stage-dist/contents"), "new generation")?;
    let (entered, ready) = mpsc::channel();
    let (resume, resumed) = mpsc::channel();
    let product = root.to_owned();
    let first = std::thread::spawn(move || -> Result<()> {
        let owner = BuildLock::acquire(&product)?;
        entered.send(())?;
        resumed.recv()?;
        Ok(publish_distribution(
            &owner,
            &product.join("dist"),
            &product.join("stage-dist"),
            &product.join("backups"),
            None,
        )?)
    });
    ready.recv_timeout(std::time::Duration::from_secs(5))?;
    let options = Options {
        root: root.into(),
        offline: true,
        debug: true,
        dist: None,
    };
    let competing = build(&options).unwrap_err();
    assert!(matches!(
        competing,
        BuildError::Lock(LockError::Busy { .. })
    ));
    assert_eq!(fs::read_to_string(&contents)?, "old generation");
    resume.send(())?;
    first.join().expect("first producer panicked")?;
    assert_eq!(fs::read_to_string(contents)?, "new generation");
    assert!(root.join("target/.blog-assets/build.lock").is_file());
    let next = BuildLock::acquire(root)?;
    next.validate(root)?;
    Ok(())
}

#[test]
fn producer_handoff_releases_lock_with_a_retained_handle() -> Result<()> {
    for explicit in [false, true] {
        let fixture = tempfile::tempdir()?;
        let root = fixture.path();
        let owner = BuildLock::acquire(root)?;
        let retained = owner.file.as_ref().unwrap().try_clone()?;
        assert!(matches!(
            BuildLock::acquire(root),
            Err(LockError::Busy { .. })
        ));

        if explicit {
            owner.release()?;
        } else {
            drop(owner);
        }
        let next = BuildLock::acquire(root)?;
        drop(retained);
        assert!(matches!(
            BuildLock::acquire(root),
            Err(LockError::Busy { .. })
        ));
        next.release()?;
        BuildLock::acquire(root)?.release()?;
    }
    Ok(())
}

#[test]
fn build_ownership_cannot_be_used_for_another_product_root() -> Result<()> {
    let first = tempfile::tempdir()?;
    let other = tempfile::tempdir()?;
    let owner = BuildLock::acquire(first.path())?;
    let options = Options {
        root: other.path().into(),
        offline: true,
        debug: true,
        dist: None,
    };
    let error = build_locked(&options, &owner).unwrap_err();
    assert!(
        error
            .to_string()
            .contains("lock belongs to another product root")
    );
    Ok(())
}

#[cfg(unix)]
#[test]
fn unsafe_lock_files_are_rejected_without_repair_or_mutation() -> Result<()> {
    use std::os::unix::fs::{MetadataExt, symlink};
    let repository = tempfile::tempdir()?;
    let external = tempfile::NamedTempFile::new()?;
    fs::write(external.path(), "unrelated bytes")?;
    let directory = repository.path().join("target/.blog-assets");
    fs::create_dir_all(&directory)?;
    let lock = directory.join("build.lock");
    symlink(external.path(), &lock)?;
    assert!(BuildLock::acquire(repository.path()).is_err());
    assert!(fs::symlink_metadata(&lock)?.file_type().is_symlink());
    assert_eq!(fs::read(external.path())?, b"unrelated bytes");
    fs::remove_file(&lock)?;
    fs::hard_link(external.path(), &lock)?;
    assert!(BuildLock::acquire(repository.path()).is_err());
    assert_eq!(fs::metadata(&lock)?.nlink(), 2);
    assert_eq!(fs::read(external.path())?, b"unrelated bytes");
    Ok(())
}

#[test]
fn build_lock_rejects_symlinked_and_non_directory_ancestors() -> Result<()> {
    let repository = tempfile::tempdir()?;
    let external = tempfile::tempdir()?;
    let target = repository.path().join("target");
    std::os::unix::fs::symlink(external.path(), &target)?;
    assert!(matches!(
        BuildLock::acquire(repository.path()),
        Err(LockError::Source(inventory::InventoryError::InspectPath { path, .. })) if path == target
    ));
    assert!(!external.path().join(".blog-assets").exists());

    fs::remove_file(&target)?;
    fs::write(&target, b"not a directory")?;
    assert!(matches!(
        BuildLock::acquire(repository.path()),
        Err(LockError::Inspect { path, source })
            if path == target.join(".blog-assets") && source.kind() == std::io::ErrorKind::NotADirectory
    ));
    Ok(())
}

#[test]
fn library_failures_keep_the_public_thread_safe_error_contract() {
    fn error_type<T: std::error::Error + Send + Sync + 'static>() {}
    error_type::<BuildError>();
    error_type::<LockError>();
    error_type::<DistributionError>();
    error_type::<PublishError>();
    error_type::<ProcessError>();
    error_type::<inventory::InventoryError>();
    error_type::<server_build::NativeBuildError>();
}

#[test]
fn non_unicode_distribution_is_rejected_before_artifact_publication() -> Result<()> {
    use std::os::unix::ffi::OsStringExt;
    let root = tempfile::tempdir()?;
    let output = root.path().join(std::ffi::OsString::from_vec(vec![0xff]));
    let options = Options {
        root: root.path().to_owned(),
        offline: true,
        debug: false,
        dist: Some(output.clone()),
    };
    assert!(
        matches!(distribution(&options), Err(DistributionError::NonUnicodeOutput(path)) if path == output)
    );
    assert!(!output.exists());
    Ok(())
}

#[test]
fn distribution_protection_matches_path_components() {
    let root = Path::new("/example/blog");
    for (output, protected) in [
        ("/", true),
        ("/example", true),
        ("/example/blog", true),
        ("/example/blog/src", true),
        ("/example/blog/src/web", true),
        ("/example/blog/src/web/pkg", true),
        ("/example/blog/src/web/dist-copy", true),
        ("/example/blog/src/web/./dist", false),
        ("/example/blog/src/web/dist/nested", false),
        ("/example/blog/test/output", true),
        ("/example/blog/crates/output", true),
        ("/example/blog/tools/output", true),
        ("/example/blog/compliance/output", true),
        ("/example/blog/docs/output", true),
        ("/example/blog/vendor/output", true),
        ("/example/blog/test-output", false),
        ("/example/blog/target/output", false),
        ("/example/blog-copy/src", false),
    ] {
        assert_eq!(
            validate_distribution(root, Path::new(output)).is_err(),
            protected,
            "classify {output}"
        );
    }
}

#[test]
fn distribution_protects_source_and_instance_paths_under_the_physical_product_root() -> Result<()> {
    let fixture = tempfile::tempdir()?;
    let root = fixture.path().join("product");
    fs::create_dir(&root)?;
    fs::create_dir(fixture.path().join("alias"))?;
    let protected = [
        "src",
        "docs",
        "test",
        "compliance",
        "vendor",
        ".cargo",
        ".git",
        ".github",
        "deploy",
        "config",
        "state",
        "media",
        "logs",
        "run",
    ];
    for directory in protected {
        fs::create_dir(root.join(directory))?;
    }
    let aliased_root = fixture.path().join("alias/../product");
    for directory in protected {
        let options = Options {
            root: aliased_root.clone(),
            offline: true,
            debug: false,
            dist: Some(root.join(directory)),
        };
        assert!(
            matches!(
                distribution(&options),
                Err(DistributionError::ProtectedDirectory)
            ),
            "an aliased root must still protect {directory}"
        );
    }
    let mut options = Options {
        root: aliased_root,
        offline: true,
        debug: false,
        dist: Some(root.join("generated")),
    };
    assert_eq!(distribution(&options)?, root.join("generated"));

    options.dist = Some(root.join("src/web/pkg/nested"));
    assert!(matches!(
        distribution(&options),
        Err(DistributionError::ProtectedDirectory)
    ));
    assert!(!root.join("src/web").exists());

    fs::create_dir(root.join("generated"))?;
    fs::create_dir(root.join("src/web"))?;
    options.dist = Some(root.join("generated/../src/web/pkg"));
    assert!(matches!(
        distribution(&options),
        Err(DistributionError::ProtectedDirectory)
    ));
    options.dist = Some(root.join("generated/../state/new-parent/output"));
    assert!(matches!(
        distribution(&options),
        Err(DistributionError::ProtectedDirectory)
    ));
    assert!(!root.join("state/new-parent").exists());

    let link = root.join("linked");
    std::os::unix::fs::symlink(root.join("generated"), &link)?;
    options.dist = Some(link.join("output"));
    assert!(matches!(
        distribution(&options),
        Err(DistributionError::Source(inventory::InventoryError::InspectPath { path, .. }))
            if path == link
    ));
    assert!(!root.join("generated/output").exists());

    options.dist = Some(link.join("new-parent/nested/output"));
    assert!(matches!(
        distribution(&options),
        Err(DistributionError::Source(inventory::InventoryError::InspectPath { path, .. }))
            if path == link
    ));
    assert!(!root.join("generated/new-parent").exists());

    let file = root.join("file");
    fs::write(&file, "not a directory")?;
    options.dist = Some(file.join("output"));
    assert!(matches!(
        distribution(&options),
        Err(DistributionError::CreateParent { path, .. }) if path == file
    ));
    Ok(())
}
