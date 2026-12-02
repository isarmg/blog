use super::*;
use crate::schema_identity::SchemaRow;
use crate::sqlite::MAX_SCHEMA_OBJECTS;
use std::fmt::Write as _;

#[test]
fn fingerprints_canonical_schema_inside_and_outside_tokio() -> Result<(), Box<dyn std::error::Error>>
{
    let ddl = [
        "CREATE TABLE items(id INTEGER PRIMARY KEY, value TEXT NOT NULL)",
        "CREATE INDEX items_value ON items(value)",
        crate::schema_identity::PRODUCT_METADATA_DDL,
    ];
    let expected = schema_fingerprint(&[
        SchemaRow::new(
            "index",
            "items_value",
            "items",
            "CREATE INDEX items_value ON items(value)",
        ),
        SchemaRow::new("table", "items", "items", ddl[0]),
    ])?;
    assert_eq!(fingerprint_trusted_ddl(&ddl)?, expected);
    tokio::runtime::Builder::new_current_thread()
        .build()?
        .block_on(async {
            assert_eq!(fingerprint_trusted_ddl(&ddl).unwrap(), expected);
        });
    Ok(())
}

#[test]
fn rejects_input_and_schema_object_excess_and_sql_errors() {
    assert!(matches!(
        fingerprint_trusted_ddl(&vec!["SELECT 1"; MAX_FRAGMENTS + 1]),
        Err(DdlFingerprintError::InputLimit)
    ));
    assert!(matches!(
        fingerprint_trusted_ddl(&[&"x".repeat(MAX_DDL_BYTES + 1)]),
        Err(DdlFingerprintError::InputLimit)
    ));
    assert!(matches!(
        fingerprint_trusted_ddl(&["CREATE not valid"]),
        Err(DdlFingerprintError::Sqlite(_))
    ));
    let mut ddl = String::new();
    for index in 0..=MAX_SCHEMA_OBJECTS {
        write!(ddl, "CREATE TABLE item_{index}(id INTEGER);").unwrap();
    }
    // Measure the schema object budget independently of the runtime deadline
    // tested below. Building all 1025 tables can take longer on a busy runner.
    let overflow = crate::sqlite::block_on_sqlite_connection(async {
        let mut connection =
            SqliteConnection::connect_with(&SqliteConnectOptions::new().in_memory(true))
                .await
                .unwrap();
        let result = evaluate(
            &mut connection,
            &[&ddl],
            Instant::now() + Duration::from_secs(30),
        )
        .await;
        connection.close().await.unwrap();
        result.unwrap_err()
    });
    assert!(
        matches!(overflow, DdlFingerprintError::ResultLimit),
        "{overflow:?}"
    );
    // A failed evaluation is closed; a fresh evaluation remains usable.
    assert!(fingerprint_trusted_ddl(&["CREATE TABLE after_failure(id INTEGER)"]).is_ok());
}

#[test]
fn native_progress_interrupts_unbounded_trusted_evaluation() {
    let start = Instant::now();
    let error = fingerprint_trusted_ddl(&[
            "WITH RECURSIVE values_(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM values_) SELECT sum(n) FROM values_"
        ]).unwrap_err();
    let DdlFingerprintError::EvaluationDeadline(source) = error else {
        panic!("native progress interruption must preserve the SQLite error");
    };
    assert_eq!(
        source.as_database_error().unwrap().code().as_deref(),
        Some(SQLITE_INTERRUPT_CODE)
    );
    assert!(start.elapsed() < Duration::from_secs(10));
}

#[test]
fn completed_native_evaluation_retains_its_fingerprint_after_the_deadline() {
    crate::sqlite::block_on_sqlite_connection(async {
        let mut connection =
            SqliteConnection::connect_with(&SqliteConnectOptions::new().in_memory(true))
                .await
                .unwrap();
        // This bounded empty-schema query finishes before its native progress
        // callback fires. Its valid result remains usable after the deadline.
        let result = evaluate(&mut connection, &[], Instant::now()).await;
        connection.close().await.unwrap();
        assert_eq!(result.unwrap(), schema_fingerprint(&[]).unwrap());
    });
}
