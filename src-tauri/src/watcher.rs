use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::{mpsc, Mutex};
use std::time::{Duration, Instant};

use notify::{RecommendedWatcher, RecursiveMode, Watcher};
use tauri::{AppHandle, Emitter, Manager};

use crate::markdown;

/// Watches the parent directories of open files (editors often replace the
/// file on save, which would break a watch on the file itself) and re-renders
/// any open file that changes.
pub struct FileWatch {
    watcher: Mutex<RecommendedWatcher>,
    files: Mutex<HashSet<PathBuf>>,
    dirs: Mutex<HashMap<PathBuf, usize>>,
}

pub fn init(app: &AppHandle) -> notify::Result<()> {
    let (tx, rx) = mpsc::channel::<notify::Result<notify::Event>>();
    let watcher = notify::recommended_watcher(move |res| {
        let _ = tx.send(res);
    })?;
    app.manage(FileWatch {
        watcher: Mutex::new(watcher),
        files: Mutex::new(HashSet::new()),
        dirs: Mutex::new(HashMap::new()),
    });

    let handle = app.clone();
    std::thread::spawn(move || {
        let mut last_emit: HashMap<PathBuf, Instant> = HashMap::new();
        while let Ok(res) = rx.recv() {
            let Ok(event) = res else { continue };
            let state = handle.state::<FileWatch>();
            let changed: Vec<PathBuf> = {
                let files = state.files.lock().unwrap();
                event
                    .paths
                    .iter()
                    .filter(|p| files.contains(*p))
                    .cloned()
                    .collect()
            };
            for path in changed {
                let now = Instant::now();
                let recently = last_emit
                    .get(&path)
                    .is_some_and(|t| now.duration_since(*t) < Duration::from_millis(300));
                if recently {
                    continue;
                }
                last_emit.insert(path.clone(), now);

                // Give the editor a beat to finish writing; atomic saves
                // produce several events and a briefly incomplete file.
                std::thread::sleep(Duration::from_millis(150));
                let mut rendered = markdown::render_file(&path);
                if rendered.is_err() {
                    std::thread::sleep(Duration::from_millis(300));
                    rendered = markdown::render_file(&path);
                }
                if let Ok(html) = rendered {
                    let name = path
                        .file_name()
                        .map(|n| n.to_string_lossy().into_owned())
                        .unwrap_or_default();
                    let _ = handle.emit(
                        "file-changed",
                        serde_json::json!({
                            "path": path.display().to_string(),
                            "name": name,
                            "html": html,
                        }),
                    );
                }
            }
        }
    });
    Ok(())
}

pub fn watch(app: &AppHandle, path: &Path) {
    let canonical = path.canonicalize().unwrap_or_else(|_| path.to_path_buf());
    let Some(dir) = canonical.parent().map(Path::to_path_buf) else {
        return;
    };
    let state = app.state::<FileWatch>();
    if !state.files.lock().unwrap().insert(canonical) {
        return; // already watched
    }
    let mut dirs = state.dirs.lock().unwrap();
    let count = dirs.entry(dir.clone()).or_insert(0);
    if *count == 0 {
        let _ = state
            .watcher
            .lock()
            .unwrap()
            .watch(&dir, RecursiveMode::NonRecursive);
    }
    *count += 1;
}

pub fn unwatch(app: &AppHandle, path: &Path) {
    let canonical = path.canonicalize().unwrap_or_else(|_| path.to_path_buf());
    let Some(dir) = canonical.parent().map(Path::to_path_buf) else {
        return;
    };
    let state = app.state::<FileWatch>();
    if !state.files.lock().unwrap().remove(&canonical) {
        return;
    }
    let mut dirs = state.dirs.lock().unwrap();
    if let Some(count) = dirs.get_mut(&dir) {
        *count -= 1;
        if *count == 0 {
            dirs.remove(&dir);
            let _ = state.watcher.lock().unwrap().unwatch(&dir);
        }
    }
}
