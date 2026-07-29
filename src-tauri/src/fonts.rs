use font_kit::source::SystemSource;

pub fn families() -> Vec<String> {
    let mut names = SystemSource::new().all_families().unwrap_or_default();
    names.retain(|n| !n.starts_with('.'));
    names.sort_unstable_by(|a, b| a.to_lowercase().cmp(&b.to_lowercase()));
    names.dedup();
    names
}
