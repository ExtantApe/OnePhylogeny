//! OnePhylogeny desktop: files the user picks, NCBI requests, and running an allow-listed tree builder as a separate program.

use serde::Serialize;
use std::path::PathBuf;
use std::process::Command;

/// The only programs the interface may run.
const ALLOWED: [&str; 2] = ["iqtree3", "iqtree2"];
/// Apps opened from Finder don't inherit a shell's PATH, so look where package managers install.
const SEARCH: [&str; 3] = ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin"];

fn locate(tool: &str) -> Result<PathBuf, String> {
    if !ALLOWED.contains(&tool) {
        return Err(format!("{tool} is not an allowed tool"));
    }
    SEARCH
        .iter()
        .map(|dir| PathBuf::from(dir).join(tool))
        .find(|path| path.is_file())
        .ok_or_else(|| format!("{tool} was not found"))
}

#[derive(Serialize)]
struct ToolOutput {
    code: i32,
    stdout: String,
    stderr: String,
}

#[tauri::command]
async fn tool_version(tool: String) -> Result<Option<String>, String> {
    let Ok(path) = locate(&tool) else { return Ok(None) };
    tauri::async_runtime::spawn_blocking(move || {
        let output = Command::new(path).arg("--version").output().map_err(|e| e.to_string())?;
        let text = String::from_utf8_lossy(&output.stdout);
        Ok(Some(text.lines().find(|l| !l.trim().is_empty()).unwrap_or("unknown version").to_string()))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn run_tool(tool: String, args: Vec<String>, cwd: String) -> Result<ToolOutput, String> {
    let path = locate(&tool)?;
    tauri::async_runtime::spawn_blocking(move || {
        let output = Command::new(path).args(args).current_dir(cwd).output().map_err(|e| e.to_string())?;
        Ok(ToolOutput {
            code: output.status.code().unwrap_or(-1),
            stdout: String::from_utf8_lossy(&output.stdout).into_owned(),
            stderr: String::from_utf8_lossy(&output.stderr).into_owned(),
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

/// The system print dialog for the window (the web view's own `window.print()` does nothing on macOS).
#[tauri::command]
fn print_window(window: tauri::WebviewWindow) -> Result<(), String> {
    window.print().map_err(|e| e.to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_http::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_store::Builder::new().build())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .invoke_handler(tauri::generate_handler![tool_version, run_tool, print_window])
        .run(tauri::generate_context!())
        .expect("error while running OnePhylogeny");
}

#[cfg(test)]
mod tests {
    use super::{locate, ALLOWED, SEARCH};

    #[test]
    fn refuses_tools_outside_the_allow_list() {
        assert!(locate("sh").unwrap_err().contains("not an allowed tool"));
        assert!(locate("/bin/sh").unwrap_err().contains("not an allowed tool"));
    }

    /// Near misses of an allowed name: paths, traversal, padding, case and suffixes must not slip through.
    #[test]
    fn refuses_near_misses_of_allowed_names() {
        for tool in [
            "",
            "iqtree",
            "IQTREE3",
            "iqtree3 ",
            " iqtree2",
            "iqtree3.exe",
            "iqtree3;sh",
            "../iqtree3",
            "./iqtree2",
            "/usr/bin/iqtree3",
            "/opt/homebrew/bin/iqtree2",
        ] {
            let err = locate(tool).unwrap_err();
            assert!(err.contains("not an allowed tool"), "{tool:?} gave {err:?}");
        }
    }

    /// An allowed tool resolves only to that file name inside one of the search folders, or reports it wasn't found.
    #[test]
    fn allowed_tools_resolve_only_inside_the_search_folders() {
        for tool in ALLOWED {
            match locate(tool) {
                Ok(path) => {
                    assert_eq!(path.file_name().and_then(|n| n.to_str()), Some(tool));
                    let dir = path.parent().and_then(|d| d.to_str()).unwrap_or_default();
                    assert!(SEARCH.contains(&dir), "{tool} resolved outside the search folders: {path:?}");
                    assert!(path.is_file());
                }
                Err(err) => assert_eq!(err, format!("{tool} was not found")),
            }
        }
    }
}
