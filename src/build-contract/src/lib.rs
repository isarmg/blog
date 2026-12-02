//! Build identifiers and asset inventories without HTTP, SQLite or filesystem dependencies.

pub mod identity;
pub mod manifest;

/// Whether `value` has the 64 lowercase hex digits of a canonical SHA-256 digest.
#[must_use]
pub fn is_sha256_hex(value: &str) -> bool {
    is_lower_hex(value, 64)
}

/// Whether `value` has the 40 lowercase hex digits used for a full Git revision.
#[must_use]
pub fn is_git_revision_hex(value: &str) -> bool {
    is_lower_hex(value, 40)
}

fn is_lower_hex(value: &str, digits: usize) -> bool {
    value.len() == digits
        && value
            .bytes()
            .all(|b| b.is_ascii_digit() || matches!(b, b'a'..=b'f'))
}
