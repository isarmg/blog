//! Decode the native build's process output into the selected executable.
use super::{NativeBuildError, Result, artifact::canonicalize};
use crate::process;
use serde::Deserialize;
use std::{
    collections::BTreeSet,
    fs,
    io::{self, Write},
    path::PathBuf,
    process::Command,
};

#[derive(Deserialize)]
#[serde(tag = "reason", rename_all = "kebab-case")]
enum CargoMessage {
    CompilerMessage {
        message: CompilerDiagnostic,
    },
    CompilerArtifact {
        target: CompilerTarget,
        executable: Option<PathBuf>,
    },
    BuildScriptExecuted {},
    BuildFinished {},
}

#[derive(Deserialize)]
struct CompilerDiagnostic {
    rendered: Option<String>,
}

#[derive(Deserialize)]
struct CompilerTarget {
    name: String,
    kind: Vec<String>,
}

pub(super) fn native_binary(command: &mut Command, binary_name: &str) -> Result<PathBuf> {
    let output = process::run(
        command,
        process::Policy::build(64 * 1024 * 1024),
        "Build native server",
    )
    .map_err(NativeBuildError::Compilation)?;
    let mut binaries = BTreeSet::new();
    for line in output
        .split(|b| *b == b'\n')
        .filter(|line| !line.is_empty())
    {
        let message: CargoMessage =
            serde_json::from_slice(line).map_err(NativeBuildError::CompilerMessage)?;
        match message {
            CargoMessage::CompilerMessage { message } => {
                if let Some(rendered) = message.rendered {
                    write!(io::stderr().lock(), "{rendered}")
                        .map_err(NativeBuildError::CompilerDiagnostic)?;
                }
            }
            CargoMessage::CompilerArtifact { target, executable } => {
                if target.name == binary_name
                    && target.kind.iter().any(|kind| kind == "bin")
                    && let Some(file) = executable
                {
                    if !fs::symlink_metadata(&file)
                        .map_err(|source| NativeBuildError::InspectArtifact {
                            path: file.clone(),
                            source,
                        })?
                        .is_file()
                    {
                        return Err(NativeBuildError::InvalidExecutable);
                    }
                    binaries.insert(canonicalize(&file)?);
                }
            }
            CargoMessage::BuildScriptExecuted {} | CargoMessage::BuildFinished {} => {}
        }
    }

    if binaries.len() != 1 {
        return Err(NativeBuildError::ExecutableCount);
    }
    Ok(binaries
        .pop_first()
        .expect("invariant: compiler reported exactly one executable"))
}
