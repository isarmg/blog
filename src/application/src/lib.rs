//! Repository-owned Linux AMD64 support for blog.
#![deny(unsafe_code, unsafe_op_in_unsafe_fn)]
#[cfg(not(all(
    target_os = "linux",
    target_arch = "x86_64",
    target_env = "gnu",
    target_pointer_width = "64"
)))]
compile_error!("blog-application supports only x86_64-unknown-linux-gnu");
extern crate self as blog_application;
pub mod admin_auth;
pub mod admin_axum;
pub mod admin_core;
pub mod admin_sqlite;
mod body_read;
pub mod config;
pub mod configuration_contract;
pub mod contracts;
pub mod error;
pub mod fs_safety;
pub mod installation_material;
pub mod log;
pub(crate) mod platform_db;
pub mod schema_identity;
pub(crate) mod secret_envelope;
pub mod server_cli;
pub mod server_layout;
pub mod server_runtime;
pub mod server_target;
pub mod sqlite;
pub mod state_file;
#[cfg(test)]
#[path = "../../../test/application/support/mod.rs"]
pub(crate) mod testkit;
pub mod web_assets;

/// Encode each byte as two lowercase ASCII hex digits, without a prefix.
#[must_use]
pub fn hexadecimal(bytes: &[u8]) -> String {
    const DIGITS: &[u8; 16] = b"0123456789abcdef";
    let mut output = String::with_capacity(bytes.len() * 2);
    for &byte in bytes {
        output.push(char::from(DIGITS[usize::from(byte >> 4)]));
        output.push(char::from(DIGITS[usize::from(byte & 0xf)]));
    }
    output
}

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
