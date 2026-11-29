use super::*;
use anyhow::Result;

#[test]
fn native_modes_match_cli_and_canonical_receipt_formats() -> Result<()> {
    for (text, mode) in [
        ("development", NativeMode::Development),
        ("candidate", NativeMode::Candidate),
        ("release", NativeMode::Release),
    ] {
        assert_eq!(text.parse::<NativeMode>()?, mode);
        assert_eq!(mode.as_str(), text);
        assert_eq!(serde_json::to_string(&mode)?, format!("\"{text}\""));
        assert_eq!(
            serde_json::from_str::<NativeMode>(&format!("\"{text}\""))?,
            mode
        );
    }
    assert!("unknown".parse::<NativeMode>().is_err());
    assert!(serde_json::from_str::<NativeMode>("\"unknown\"").is_err());
    Ok(())
}

#[test]
fn build_config_keeps_output_and_native_overrides_but_rejects_obsolete_web_settings() {
    let value = serde_json::json!({
        "format": 1,
        "web": {"dist": "custom-output"},
        "rust": {
            "manifest": "src/custom/Cargo.toml",
            "package": "custom-server",
            "binary": "custom-service",
            "source_revision_env": "CUSTOM_SOURCE_REVISION"
        }
    });
    let config: Config = serde_json::from_value(value.clone()).unwrap();
    assert_eq!(config.web.dist, "custom-output");
    assert_eq!(config.rust.manifest, "src/custom/Cargo.toml");
    assert_eq!(config.rust.package, "custom-server");
    assert_eq!(config.rust.binary, "custom-service");
    assert_eq!(config.rust.source_revision_env, "CUSTOM_SOURCE_REVISION");
    for obsolete in ["directory", "script"] {
        let mut invalid = value.clone();
        invalid["web"][obsolete] = "unused".into();
        assert!(
            serde_json::from_value::<Config>(invalid).is_err(),
            "{obsolete}"
        );
    }
}
