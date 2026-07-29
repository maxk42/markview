use std::fs;
use std::path::Path;

use base64::Engine;
use comrak::nodes::NodeValue;
use comrak::{format_html, parse_document, Arena, Options};

pub fn render_file(path: &Path) -> Result<String, String> {
    let text = fs::read_to_string(path)
        .map_err(|e| format!("Could not read {}: {e}", path.display()))?;
    Ok(render(&text, path.parent()))
}

pub fn render(text: &str, base_dir: Option<&Path>) -> String {
    let mut options = Options::default();
    options.extension.table = true;
    options.extension.strikethrough = true;
    options.extension.tasklist = true;
    options.extension.autolink = true;
    options.extension.footnotes = true;
    options.extension.alerts = true;
    options.extension.header_id_prefix = Some(String::new());
    // Raw HTML (e.g. <img>) passes through comrak and is sanitized below.
    options.render.r#unsafe = true;

    let arena = Arena::new();
    let root = parse_document(&arena, text, &options);

    if let Some(dir) = base_dir {
        for node in root.descendants() {
            if let NodeValue::Image(ref mut link) = node.data.borrow_mut().value {
                if let Some(data_uri) = local_image_data_uri(dir, &link.url) {
                    link.url = data_uri;
                }
            }
        }
    }

    let mut out = String::new();
    let _ = format_html(root, &options, &mut out);
    sanitize(&out)
}

/// Sanitize the rendered HTML. Rendering runs with `unsafe_` so raw HTML in
/// documents (inline <img>, <details>, …) works; this pass is what keeps
/// that safe. The additions cover markup comrak itself emits (task-list
/// checkboxes, footnote sections, language classes, heading anchor ids)
/// plus data: URLs for the locally-inlined images.
fn sanitize(html: &str) -> String {
    ammonia::Builder::default()
        .add_tags(["input", "section", "details", "summary", "figure", "figcaption"])
        .add_tag_attributes("input", ["type", "checked", "disabled"])
        .add_generic_attributes(["class", "id"])
        .url_schemes(std::collections::HashSet::from([
            "http", "https", "mailto", "data",
        ]))
        .clean(html)
        .to_string()
}

/// Inline local images as data: URIs so they render inside the webview.
/// comrak's safe renderer permits data:image URIs for exactly these types.
fn local_image_data_uri(dir: &Path, url: &str) -> Option<String> {
    if url.contains("://") || url.starts_with("data:") || url.starts_with("mailto:") {
        return None;
    }
    let decoded = percent_encoding::percent_decode_str(url).decode_utf8().ok()?;
    let path = dir.join(decoded.as_ref());
    let mime = match path.extension()?.to_str()?.to_ascii_lowercase().as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "svg" => "image/svg+xml",
        _ => return None,
    };
    let metadata = fs::metadata(&path).ok()?;
    if metadata.len() > 20 * 1024 * 1024 {
        return None;
    }
    let bytes = fs::read(&path).ok()?;
    Some(format!(
        "data:{mime};base64,{}",
        base64::engine::general_purpose::STANDARD.encode(bytes)
    ))
}
