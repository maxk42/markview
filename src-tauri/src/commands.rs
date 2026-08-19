use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use base64::Engine;
use serde::{Deserialize, Serialize};
use tauri::path::BaseDirectory;
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};
use tauri_plugin_store::StoreExt;

use crate::{fonts, markdown, watcher, PendingFiles};

#[derive(Clone, Serialize)]
struct OpenedFile {
    path: String,
    name: String,
    html: String,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoryEntry {
    pub path: String,
    pub name: String,
    pub ts: u64,
}

const HISTORY_CAP: usize = 200;

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn load_history(app: &AppHandle) -> Vec<HistoryEntry> {
    app.store("history.json")
        .ok()
        .and_then(|store| store.get("entries"))
        .and_then(|value| serde_json::from_value(value).ok())
        .unwrap_or_default()
}

fn record_history(app: &AppHandle, path: &Path, name: &str) {
    let Ok(store) = app.store("history.json") else {
        return;
    };
    let mut entries = load_history(app);
    let path_str = path.display().to_string();
    entries.retain(|e| e.path != path_str);
    entries.insert(
        0,
        HistoryEntry {
            path: path_str,
            name: name.to_string(),
            ts: now_ms(),
        },
    );
    entries.truncate(HISTORY_CAP);
    if let Ok(value) = serde_json::to_value(&entries) {
        store.set("entries", value);
        let _ = store.save();
        let _ = app.emit("history-changed", ());
    }
}

pub fn open_and_emit(app: &AppHandle, path: &Path) {
    // Canonicalize so tab identity, history, and watcher events all agree.
    let path = path.canonicalize().unwrap_or_else(|_| path.to_path_buf());
    match markdown::render_file(&path) {
        Ok(html) => {
            let name = path
                .file_name()
                .map(|n| n.to_string_lossy().into_owned())
                .unwrap_or_else(|| path.display().to_string());
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.set_title(&format!("{name} — MarkView"));
            }
            record_history(app, &path, &name);
            let _ = app.emit(
                "file-opened",
                OpenedFile {
                    path: path.display().to_string(),
                    name,
                    html,
                },
            );
        }
        Err(message) => {
            let _ = app.emit("file-error", message);
        }
    }
}

pub fn show_open_dialog(app: &AppHandle) {
    let handle = app.clone();
    let mut dialog = app
        .dialog()
        .file()
        .add_filter("Markdown", &["md", "markdown", "mdown", "mkd", "txt"]);
    // Parent to the window so macOS presents a sheet; unparented panels can
    // open detached under the menu bar and look like nothing happened.
    if let Some(window) = app.get_webview_window("main") {
        dialog = dialog.set_parent(&window);
    }
    dialog.pick_files(move |picked| {
        for file in picked.unwrap_or_default() {
            if let Ok(path) = file.into_path() {
                open_and_emit(&handle, &path);
            }
        }
    });
}

#[tauri::command]
pub fn open_path(
    app: AppHandle,
    path: String,
    base: Option<String>,
    quiet: Option<bool>,
) -> Result<(), String> {
    let decoded = percent_encoding::percent_decode_str(&path)
        .decode_utf8()
        .map_err(|_| format!("Not a valid path: {path}"))?
        .into_owned();
    let mut resolved = PathBuf::from(&decoded);
    if resolved.is_relative() {
        if let Some(parent) = base.as_deref().and_then(|b| Path::new(b).parent()) {
            resolved = parent.join(&resolved);
        }
    }
    match resolved.canonicalize() {
        Ok(resolved) => {
            open_and_emit(&app, &resolved);
            Ok(())
        }
        Err(e) => {
            let message = format!("Cannot open {decoded}: {e}");
            if !quiet.unwrap_or(false) {
                let _ = app.emit("file-error", &message);
            }
            Err(message)
        }
    }
}

#[tauri::command]
pub fn open_file_dialog(app: AppHandle) {
    show_open_dialog(&app);
}

#[tauri::command]
pub fn take_pending_files(app: AppHandle) -> Vec<String> {
    let state = app.state::<PendingFiles>();
    let mut pending = state.0.lock().unwrap();
    pending.drain(..).map(|p| p.display().to_string()).collect()
}

#[tauri::command]
pub fn list_fonts() -> Vec<String> {
    fonts::families()
}

/// Preferences are an opaque JSON blob; the frontend owns the schema.
#[tauri::command]
pub fn get_prefs(app: AppHandle) -> serde_json::Value {
    app.store("prefs.json")
        .ok()
        .and_then(|store| store.get("prefs"))
        .unwrap_or(serde_json::Value::Null)
}

#[tauri::command]
pub fn set_prefs(app: AppHandle, prefs: serde_json::Value) -> Result<(), String> {
    let store = app.store("prefs.json").map_err(|e| e.to_string())?;
    store.set("prefs", prefs);
    store.save().map_err(|e| e.to_string())
}

/// Native confirmation dialog; resolves to true when the user confirms.
/// Runs on a command thread, so the blocking variant is safe here.
#[tauri::command]
pub async fn confirm_dialog(
    app: AppHandle,
    title: String,
    message: String,
    confirm_label: String,
) -> bool {
    let mut dialog = app
        .dialog()
        .message(message)
        .title(title)
        .kind(MessageDialogKind::Warning)
        .buttons(MessageDialogButtons::OkCancelCustom(
            confirm_label,
            "Cancel".into(),
        ));
    if let Some(window) = app.get_webview_window("main") {
        dialog = dialog.parent(&window);
    }
    dialog.blocking_show()
}

#[tauri::command]
pub fn get_history(app: AppHandle) -> Vec<HistoryEntry> {
    load_history(&app)
}

#[tauri::command]
pub fn clear_history(app: AppHandle) {
    let handle = app.clone();
    let mut dialog = app
        .dialog()
        .message("This removes every entry from MarkView's file history. The files themselves are not touched.")
        .title("Clear History?")
        .kind(MessageDialogKind::Warning)
        .buttons(MessageDialogButtons::OkCancelCustom(
            "Clear History".into(),
            "Cancel".into(),
        ));
    if let Some(window) = app.get_webview_window("main") {
        dialog = dialog.parent(&window);
    }
    dialog.show(move |confirmed| {
        if confirmed {
            if let Ok(store) = handle.store("history.json") {
                store.set("entries", serde_json::json!([]));
                let _ = store.save();
            }
            let _ = handle.emit("history-changed", ());
        }
    });
}

#[tauri::command]
pub fn watch_file(app: AppHandle, path: String) {
    watcher::watch(&app, Path::new(&path));
}

#[tauri::command]
pub fn unwatch_file(app: AppHandle, path: String) {
    watcher::unwatch(&app, Path::new(&path));
}

#[tauri::command]
pub fn set_window_title(app: AppHandle, title: String) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.set_title(&title);
    }
}

#[tauri::command]
pub fn close_app_window(app: AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.close();
    }
}

#[tauri::command]
pub fn export_html(app: AppHandle, suggested_name: String, html: String) {
    let handle = app.clone();
    let mut dialog = app
        .dialog()
        .file()
        .set_file_name(&suggested_name)
        .add_filter("HTML", &["html"]);
    if let Some(window) = app.get_webview_window("main") {
        dialog = dialog.set_parent(&window);
    }
    dialog.save_file(move |picked| {
        let Some(file) = picked else { return };
        let Ok(path) = file.into_path() else { return };
        match std::fs::write(&path, &html) {
            Ok(()) => {
                let name = path
                    .file_name()
                    .map(|n| n.to_string_lossy().into_owned())
                    .unwrap_or_default();
                let _ = handle.emit("notice", format!("Exported {name}"));
            }
            Err(e) => {
                let _ = handle.emit("file-error", format!("Export failed: {e}"));
            }
        }
    });
}

#[tauri::command]
pub fn export_png(app: AppHandle, suggested_name: String, html: String, width: u32) {
    let handle = app.clone();
    let mut dialog = app
        .dialog()
        .file()
        .set_file_name(&suggested_name)
        .add_filter("PNG image", &["png"]);
    if let Some(window) = app.get_webview_window("main") {
        dialog = dialog.set_parent(&window);
    }
    dialog.save_file(move |picked| {
        let Some(file) = picked else { return };
        let Ok(out) = file.into_path() else { return };
        let _ = handle.emit("notice", "Rendering PNG…");
        let worker = handle.clone();
        std::thread::spawn(move || match render_png(&worker, &html, width, &out) {
            Ok(()) => {
                let name = out
                    .file_name()
                    .map(|n| n.to_string_lossy().into_owned())
                    .unwrap_or_default();
                let _ = worker.emit("notice", format!("Exported {name}"));
            }
            Err(e) => {
                let _ = worker.emit("file-error", format!("PNG export failed: {e}"));
            }
        });
    });
}

/// Renders via the bundled offscreen-WebKit helper script.
fn render_png(app: &AppHandle, html: &str, width: u32, out: &Path) -> Result<(), String> {
    let script = app
        .path()
        .resolve("resources/html2png.swift", BaseDirectory::Resource)
        .map_err(|e| format!("renderer script not found: {e}"))?;
    let tmp = std::env::temp_dir().join(format!(
        "markview-export-{}-{}.html",
        std::process::id(),
        now_ms()
    ));
    std::fs::write(&tmp, html).map_err(|e| e.to_string())?;
    let output = std::process::Command::new("swift")
        .arg(&script)
        .arg(&tmp)
        .arg(out)
        .arg(width.to_string())
        .output();
    let _ = std::fs::remove_file(&tmp);
    let output = output.map_err(|e| format!("could not run swift: {e}"))?;
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(stderr.trim().to_string());
    }
    Ok(())
}

#[tauri::command]
pub fn save_image(app: AppHandle, data_url: String, suggested_name: String) {
    let Some((header, payload)) = data_url.split_once(',') else {
        let _ = app.emit("file-error", "Unrecognized image data");
        return;
    };
    if !header.starts_with("data:") || !header.ends_with(";base64") {
        let _ = app.emit("file-error", "Unrecognized image data");
        return;
    }
    let Ok(bytes) = base64::engine::general_purpose::STANDARD.decode(payload) else {
        let _ = app.emit("file-error", "Could not decode image data");
        return;
    };
    let ext = suggested_name
        .rsplit_once('.')
        .map(|(_, e)| e.to_string())
        .unwrap_or_else(|| "png".into());
    let handle = app.clone();
    let mut dialog = app
        .dialog()
        .file()
        .set_file_name(&suggested_name)
        .add_filter("Image", &[ext.as_str()]);
    if let Some(window) = app.get_webview_window("main") {
        dialog = dialog.set_parent(&window);
    }
    dialog.save_file(move |picked| {
        let Some(file) = picked else { return };
        let Ok(path) = file.into_path() else { return };
        match std::fs::write(&path, &bytes) {
            Ok(()) => {
                let name = path
                    .file_name()
                    .map(|n| n.to_string_lossy().into_owned())
                    .unwrap_or_default();
                let _ = handle.emit("notice", format!("Saved {name}"));
            }
            Err(e) => {
                let _ = handle.emit("file-error", format!("Could not save image: {e}"));
            }
        }
    });
}

#[tauri::command]
pub fn frontend_log(message: String) {
    eprintln!("[markview:js] {message}");
}

/// Opens the file in the user's default text editor. `open -t` asks
/// LaunchServices for the text-editor handler; a plain `open` would use the
/// default app for .md files, which may be MarkView itself.
#[tauri::command]
pub async fn edit_file(path: String) -> Result<(), String> {
    let resolved = Path::new(&path)
        .canonicalize()
        .map_err(|e| format!("Cannot edit {path}: {e}"))?;
    let output = std::process::Command::new("open")
        .arg("-t")
        .arg(&resolved)
        .output()
        .map_err(|e| format!("Could not launch editor: {e}"))?;
    if output.status.success() {
        Ok(())
    } else {
        let stderr = String::from_utf8_lossy(&output.stderr);
        Err(format!("Could not open editor: {}", stderr.trim()))
    }
}

#[tauri::command]
pub fn open_external(url: String) -> Result<(), String> {
    if !(url.starts_with("http://") || url.starts_with("https://") || url.starts_with("mailto:")) {
        return Err("Only web and mail links can be opened".into());
    }
    std::process::Command::new("open")
        .arg(&url)
        .spawn()
        .map(|_| ())
        .map_err(|e| e.to_string())
}
