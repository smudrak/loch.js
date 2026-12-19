#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use serde::Serialize;
use std::{
    ffi::OsString,
    path::{Path, PathBuf},
    sync::Mutex,
    time::UNIX_EPOCH,
};
use tauri::{Emitter, Manager};

struct PendingFile(Mutex<Option<PathBuf>>);

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct OpenedFile {
    name: String,
    path: Option<String>,
    size: u64,
    last_modified: u64,
    error: Option<String>,
}

fn argument_paths(args: impl IntoIterator<Item = OsString>, cwd: &Path) -> Vec<PathBuf> {
    args.into_iter()
        .filter_map(|arg| {
            let text = arg.to_string_lossy();
            if text.starts_with('-') {
                return None;
            }
            let path = if text.starts_with("file:") {
                tauri::Url::parse(&text).ok()?.to_file_path().ok()?
            } else if text.contains("://") {
                return None;
            } else {
                PathBuf::from(&arg)
            };
            Some(if path.is_absolute() {
                path
            } else {
                cwd.join(path)
            })
        })
        .collect()
}

fn queue_files(app: &tauri::AppHandle, files: impl IntoIterator<Item = PathBuf>) {
    if let Some(path) = files.into_iter().last() {
        *app.state::<PendingFile>().0.lock().unwrap() = Some(path);
        let _ = app.emit("native-open-file", ());
    }
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

#[tauri::command]
async fn take_open_file(
    app: tauri::AppHandle,
    state: tauri::State<'_, PendingFile>,
) -> Result<Option<OpenedFile>, String> {
    let path = state.0.lock().map_err(|error| error.to_string())?.take();
    let Some(path) = path else {
        return Ok(None);
    };
    tauri::async_runtime::spawn_blocking(move || {
        let name = path
            .file_name()
            .unwrap_or_default()
            .to_string_lossy()
            .into_owned();
        let open = || -> Result<(String, u64, u64), String> {
            let path = dunce::canonicalize(&path).map_err(|error| error.to_string())?;
            let metadata = path.metadata().map_err(|error| error.to_string())?;
            if !metadata.is_file() {
                return Err("The selected path is not a regular file".into());
            }
            let text = path
                .to_str()
                .ok_or("The file path is not valid UTF-8")?
                .to_owned();
            // Grant only the file explicitly supplied by the operating system.
            app.asset_protocol_scope()
                .allow_file(&path)
                .map_err(|error| error.to_string())?;
            let modified = metadata
                .modified()
                .ok()
                .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
                .map(|time| time.as_millis() as u64)
                .unwrap_or(0);
            Ok((text, metadata.len(), modified))
        };
        Some(match open() {
            Ok((path, size, last_modified)) => OpenedFile {
                name,
                path: Some(path),
                size,
                last_modified,
                error: None,
            },
            Err(error) => OpenedFile {
                name,
                path: None,
                size: 0,
                last_modified: 0,
                error: Some(error),
            },
        })
    })
    .await
    .map_err(|error| error.to_string())
}

fn main() {
    #[cfg(any(windows, target_os = "linux"))]
    let initial = argument_paths(
        std::env::args_os().skip(1),
        &std::env::current_dir().unwrap_or_default(),
    )
    .pop();
    #[cfg(not(any(windows, target_os = "linux")))]
    let initial = None;
    tauri::Builder::default()
        .manage(PendingFile(Mutex::new(initial)))
        .plugin(tauri_plugin_single_instance::init(|app, args, cwd| {
            queue_files(
                app,
                argument_paths(
                    args.into_iter().skip(1).map(OsString::from),
                    Path::new(&cwd),
                ),
            );
        }))
        .invoke_handler(tauri::generate_handler![take_open_file])
        .setup(|app| {
            // Native initialization runs even when an old service worker serves cached HTML.
            tauri::WebviewWindowBuilder::from_config(app.handle(), &app.config().app.windows[0])?
                .initialization_script(include_str!("../desktop-cache-reset.js"))
                .build()?;
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("Tauri launch failed")
        .run(|_app, _event| {
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Opened { urls } = _event {
                queue_files(
                    _app,
                    urls.into_iter().filter_map(|url| url.to_file_path().ok()),
                );
            }
        });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn paths_preserve_spaces_unicode_and_relative_locations() {
        let cwd = std::env::temp_dir();
        let paths = argument_paths(
            [
                OsString::from("cave maps/žľab.ply"),
                OsString::from("--flag"),
                OsString::from("https://example.com/a.lox"),
            ],
            &cwd,
        );
        assert_eq!(paths, vec![cwd.join("cave maps/žľab.ply")]);
    }

    #[test]
    fn file_urls_are_decoded() {
        let path = std::env::temp_dir().join("cave maps ž.stl");
        let url = tauri::Url::from_file_path(&path).unwrap();
        assert_eq!(
            argument_paths([OsString::from(url.as_str())], &std::env::temp_dir()),
            vec![path]
        );
    }
}
