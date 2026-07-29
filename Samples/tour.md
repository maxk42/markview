# MarkView feature tour

A quick spin through everything the reader renders. Change the **font**, **size**, **theme**, and **accent** from the gear menu (top right) — your choices stick between launches.

## Text basics

Body text is set in the system serif by default, because this is a *reading* app. You can emphasize with **bold**, *italics*, `inline code`, ~~strikethrough~~, and [links to the web](https://daringfireball.net/projects/markdown/), which open in your browser. Links to other markdown files open right here in the reader.

> Blockquotes get a quiet accent bar and softened ink, good for long quoted passages without shouting.

### Alerts

> [!NOTE]
> GitHub-style callouts are supported, each with its own color.

> [!TIP]
> Try toggling macOS dark mode while this window is open — everything follows instantly, including the code theme below.

> [!WARNING]
> This one is amber, for things worth a second look.

## Code

Fenced blocks are highlighted, with a small language tag in the corner:

```rust
fn main() {
    let greeting = ["Hello", "MarkView"].join(", ");
    println!("{greeting}!");
}
```

```python
from pathlib import Path

def documents(root: Path):
    """Yield every markdown file under root."""
    yield from root.rglob("*.md")
```

```bash
cargo tauri dev   # run the app with live-ish reload
cargo tauri build # produce MarkView.app
```

## Lists

1. Ordered lists count themselves
2. And keep their numbers muted
   - Nested bullets pick up the accent color
   - Like so

- [x] Render GitHub-flavored markdown
- [x] Follow system light/dark
- [ ] Your feature idea here

## A table

| Feature | Where it lives | Persisted? |
| --- | --- | --- |
| Base font | Settings → Text font | Yes |
| Text size | ⌘+ / ⌘− or Settings | Yes |
| Accent color | Settings → Accent | Yes |
| Appearance | View → Appearance | Yes |

## Images

Local images referenced with a relative path are inlined automatically, so documents stay portable — this one lives next to the tour in `Samples/`:

![The MarkView banner](markview-banner.png)

Remote images work too, and both kinds come along when you export to HTML or PDF.

## Footnotes

Markdown was created in 2004[^md] and never really left.

[^md]: John Gruber with Aaron Swartz, aiming for a format readable as plain text.

---

That's the tour — drop any `.md` file onto this window to read your own.
