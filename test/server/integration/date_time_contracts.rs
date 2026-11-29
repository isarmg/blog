//! Date and JSON contracts exercised through the server's UTC dependency set.
use chrono::{DateTime, NaiveDate, TimeZone, Utc};
use serde::{Deserialize, Serialize};

#[test]
fn timestamp_json_preserves_instants_and_rejects_invalid_dates() {
    #[derive(Debug, Deserialize, PartialEq, Serialize)]
    struct Record {
        created_at: DateTime<Utc>,
    }
    let input = r#"{"created_at":"2024-03-01T00:59:59.123+01:00"}"#;
    let record: Record = serde_json::from_str(input).unwrap();
    assert_eq!(
        record.created_at.to_rfc3339(),
        "2024-02-29T23:59:59.123+00:00"
    );
    let encoded = serde_json::to_string(&record).unwrap();
    assert_eq!(encoded, r#"{"created_at":"2024-02-29T23:59:59.123Z"}"#);
    assert_eq!(serde_json::from_str::<Record>(&encoded).unwrap(), record);
    for invalid in [
        "2023-02-29T00:00:00Z",
        "2024-13-01T00:00:00Z",
        "2024-01-01T25:00:00Z",
    ] {
        assert!(
            serde_json::from_value::<Record>(serde_json::json!({ "created_at": invalid })).is_err()
        );
    }
}

#[test]
fn calendar_and_negative_fractional_timestamps_preserve_boundaries() {
    assert!(NaiveDate::from_ymd_opt(1900, 2, 29).is_none());
    assert!(NaiveDate::from_ymd_opt(2000, 2, 29).is_some());
    assert_eq!(
        NaiveDate::from_ymd_opt(2024, 2, 29)
            .unwrap()
            .succ_opt()
            .unwrap(),
        NaiveDate::from_ymd_opt(2024, 3, 1).unwrap()
    );
    let instant = DateTime::parse_from_rfc3339("1969-12-31T23:59:59.999999999Z").unwrap();
    assert_eq!(instant.timestamp(), -1);
    assert_eq!(instant.timestamp_subsec_nanos(), 999_999_999);
    assert_eq!(instant.timestamp_nanos_opt(), Some(-1));
    assert_eq!(Utc.timestamp_opt(-1, 999_999_999).unwrap(), instant);
}
