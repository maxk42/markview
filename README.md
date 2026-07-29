# MarkView

A fast, attractive Markdown reader for macOS. Rust + [Tauri v2](https://v2.tauri.app) backend, plain HTML/CSS/JS frontend — no Node, no bundler.

- Follows the system light/dark appearance (with an in-app override)
- Customizable body and code fonts from your installed font families
- Adjustable text size (⌘+ / ⌘− / ⌘0), accent colors, and per-theme custom background/text colors
- Syntax highlighting via highlight.js
- Preferences persist between launches
- Open files via ⌘O, drag-and-drop, or Finder "Open With" (bundled app)
- Tabs for multiple open files (⌘⇧[ / ⌘⇧] to cycle, ⌘W closes a tab)
- File history (clock icon): recents, full history, clear with confirmation
- Open files auto-reload when they change on disk, keeping your scroll position

## Develop

```bash
cargo tauri dev
```

Runs the app against the static `ui/` directory. Edit `ui/**` and reload (⌘R works in dev), or restart for Rust changes.

## Build the app bundle

```bash
cargo tauri build
```

Produces `src-tauri/target/release/bundle/macos/MarkView.app`, ad-hoc signed for local use. Copy it to `/Applications` if you like. The bundled app registers as a viewer for `.md`/`.markdown` files — right-click a file → Open With → MarkView.

## Layout

- `ui/` — frontend (served as-is; `withGlobalTauri` exposes the Tauri API on `window.__TAURI__`)
- `src-tauri/src/` — Rust: markdown rendering (comrak), font enumeration (font-kit), preferences (store plugin), file opening (dialog plugin + macOS Open events)
- `tools/make-icon.swift` — regenerates `app-icon.png`, from which `src-tauri/icons/` are derived (see the script header)

## License

MIT — see [LICENSE](LICENSE).

`ui/vendor/` contains an unmodified copy of [highlight.js](https://highlightjs.org) (BSD-3-Clause) and two of its themes; their copyright headers are preserved in the files.
