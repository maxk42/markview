use std::path::PathBuf;
use std::sync::Mutex;

use tauri::menu::{Menu, MenuItemBuilder, SubmenuBuilder};
use tauri::{AppHandle, Emitter, Manager, RunEvent, Wry};

mod commands;
mod fonts;
mod markdown;
mod watcher;

/// Files delivered by macOS Open events before the webview was ready to
/// receive them; the frontend drains this on boot and on "open-pending".
pub struct PendingFiles(pub Mutex<Vec<PathBuf>>);

fn build_menu(handle: &AppHandle) -> tauri::Result<Menu<Wry>> {
    let app_menu = SubmenuBuilder::new(handle, "MarkView")
        .about(None)
        .separator()
        .hide()
        .hide_others()
        .show_all()
        .separator()
        .quit()
        .build()?;

    let open = MenuItemBuilder::with_id("open", "Open…")
        .accelerator("CmdOrCtrl+O")
        .build(handle)?;
    let close_tab = MenuItemBuilder::with_id("close-tab", "Close Tab")
        .accelerator("CmdOrCtrl+W")
        .build(handle)?;
    let export_html = MenuItemBuilder::with_id("export-html", "Export as HTML…")
        .accelerator("CmdOrCtrl+Shift+E")
        .build(handle)?;
    let export_png = MenuItemBuilder::with_id("export-png", "Export as PNG…")
        .accelerator("CmdOrCtrl+Shift+P")
        .build(handle)?;
    let print = MenuItemBuilder::with_id("print", "Print / Save as PDF…")
        .accelerator("CmdOrCtrl+P")
        .build(handle)?;
    let file_menu = SubmenuBuilder::new(handle, "File")
        .item(&open)
        .separator()
        .item(&export_html)
        .item(&export_png)
        .item(&print)
        .separator()
        .item(&close_tab)
        .build()?;

    let find = MenuItemBuilder::with_id("find", "Find…")
        .accelerator("CmdOrCtrl+F")
        .build(handle)?;
    let edit_menu = SubmenuBuilder::new(handle, "Edit")
        .copy()
        .select_all()
        .separator()
        .item(&find)
        .build()?;

    let bigger = MenuItemBuilder::with_id("font-bigger", "Make Text Bigger")
        .accelerator("CmdOrCtrl+=")
        .build(handle)?;
    let smaller = MenuItemBuilder::with_id("font-smaller", "Make Text Smaller")
        .accelerator("CmdOrCtrl+-")
        .build(handle)?;
    let reset = MenuItemBuilder::with_id("font-reset", "Reset Text Size")
        .accelerator("CmdOrCtrl+0")
        .build(handle)?;
    let theme_system = MenuItemBuilder::with_id("theme-system", "System").build(handle)?;
    let theme_light = MenuItemBuilder::with_id("theme-light", "Light").build(handle)?;
    let theme_dark = MenuItemBuilder::with_id("theme-dark", "Dark").build(handle)?;
    let appearance = SubmenuBuilder::new(handle, "Appearance")
        .item(&theme_system)
        .item(&theme_light)
        .item(&theme_dark)
        .build()?;
    let next_tab = MenuItemBuilder::with_id("next-tab", "Show Next Tab")
        .accelerator("CmdOrCtrl+Shift+]")
        .build(handle)?;
    let prev_tab = MenuItemBuilder::with_id("prev-tab", "Show Previous Tab")
        .accelerator("CmdOrCtrl+Shift+[")
        .build(handle)?;
    let view_menu = SubmenuBuilder::new(handle, "View")
        .item(&bigger)
        .item(&smaller)
        .item(&reset)
        .separator()
        .item(&next_tab)
        .item(&prev_tab)
        .separator()
        .item(&appearance)
        .build()?;

    let window_menu = SubmenuBuilder::new(handle, "Window")
        .minimize()
        .maximize()
        .build()?;

    Menu::with_items(
        handle,
        &[&app_menu, &file_menu, &edit_menu, &view_menu, &window_menu],
    )
}

fn handle_menu(app: &AppHandle, id: &str) {
    match id {
        "open" => commands::show_open_dialog(app),
        "font-bigger" => {
            let _ = app.emit("menu:font-delta", 1);
        }
        "font-smaller" => {
            let _ = app.emit("menu:font-delta", -1);
        }
        "font-reset" => {
            let _ = app.emit("menu:font-delta", 0);
        }
        "theme-system" => {
            let _ = app.emit("menu:theme", "system");
        }
        "theme-light" => {
            let _ = app.emit("menu:theme", "light");
        }
        "theme-dark" => {
            let _ = app.emit("menu:theme", "dark");
        }
        "close-tab" => {
            let _ = app.emit("menu:close-tab", ());
        }
        "find" => {
            let _ = app.emit("menu:find", ());
        }
        "export-html" => {
            let _ = app.emit("menu:export-html", ());
        }
        "export-png" => {
            let _ = app.emit("menu:export-png", ());
        }
        "print" => {
            let _ = app.emit("menu:print", ());
        }
        "next-tab" => {
            let _ = app.emit("menu:tab-delta", 1);
        }
        "prev-tab" => {
            let _ = app.emit("menu:tab-delta", -1);
        }
        _ => {}
    }
}

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_store::Builder::default().build())
        .manage(PendingFiles(Mutex::new(Vec::new())))
        .menu(build_menu)
        .on_menu_event(|app, event| handle_menu(app, event.id().as_ref()))
        .invoke_handler(tauri::generate_handler![
            commands::open_path,
            commands::open_file_dialog,
            commands::take_pending_files,
            commands::list_fonts,
            commands::get_prefs,
            commands::set_prefs,
            commands::open_external,
            commands::edit_file,
            commands::frontend_log,
            commands::get_history,
            commands::clear_history,
            commands::watch_file,
            commands::unwatch_file,
            commands::set_window_title,
            commands::close_app_window,
            commands::confirm_dialog,
            commands::export_html,
            commands::export_png,
            commands::save_image,
        ])
        .setup(|app| {
            watcher::init(app.handle())?;
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("failed to build MarkView")
        .run(|app, event| match event {
            #[cfg(target_os = "macos")]
            RunEvent::Opened { urls } => {
                let paths: Vec<PathBuf> = urls.iter().filter_map(|u| u.to_file_path().ok()).collect();
                if !paths.is_empty() {
                    app.state::<PendingFiles>().0.lock().unwrap().extend(paths);
                    let _ = app.emit("open-pending", ());
                }
            }
            _ => {}
        });
}
