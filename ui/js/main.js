'use strict';

const { listen } = window.__TAURI__.event;

/* Diagnostic breadcrumbs; surfaced in the terminal via the frontend_log command. */
function jlog(message) {
  try {
    invoke('frontend_log', { message }).catch(() => {});
  } catch (_) {}
}
window.addEventListener('error', (e) => jlog(`error: ${e.message} @ ${e.filename}:${e.lineno}`));
window.addEventListener('unhandledrejection', (e) => jlog(`unhandled rejection: ${e.reason}`));

window.addEventListener('DOMContentLoaded', boot);

async function boot() {
  await loadPrefs();
  wireDocumentLinks();
  wireSettings();
  wireHistory();
  wireSearch();
  wireDragDrop();
  wireContextMenu();
  document.getElementById('screenshot-btn').addEventListener('click', exportPng);
  await wireEvents();
  document.body.classList.remove('booting');
  refreshWelcomeRecent();
  await restoreSession();
  await drainPending();
  wireScrollTracking();
}

/* Reopen the tabs from the previous session, restoring scroll positions. */
async function restoreSession() {
  const session = prefs.session;
  if (!session.files.length) return;
  const activeEntry = session.files[session.active];
  let failed = 0;
  for (const entry of session.files) {
    try {
      await invoke('open_path', { path: entry.path, quiet: true });
    } catch {
      failed += 1;
    }
  }
  for (const entry of session.files) {
    const index = tabIndexByPath(entry.path);
    if (index >= 0) tabsState.tabs[index].scroll = entry.scroll || 0;
  }
  const activeIndex = activeEntry ? tabIndexByPath(activeEntry.path) : -1;
  if (activeIndex >= 0) activateTab(activeIndex);
  if (failed) {
    showToast(`Couldn't reopen ${failed} file${failed > 1 ? 's' : ''} from the last session`);
  }
}

/* Keep the active tab's stored scroll position fresh so it survives quit. */
function wireScrollTracking() {
  let scrollTimer = null;
  window.addEventListener(
    'scroll',
    () => {
      clearTimeout(scrollTimer);
      scrollTimer = setTimeout(() => {
        const tab = currentTab();
        if (!tab) return;
        tab.scroll = window.scrollY;
        saveSession();
      }, 500);
    },
    { passive: true }
  );
}

async function wireEvents() {
  await listen('file-opened', (e) => showDocument(e.payload));
  await listen('file-changed', (e) => applyFileChange(e.payload));
  await listen('file-error', (e) => showToast(e.payload));
  await listen('open-pending', drainPending);
  await listen('history-changed', () => {
    refreshWelcomeRecent();
    if (panelIsOpen('history')) renderHistoryPanel();
  });
  await listen('menu:font-delta', (e) => changeFontSize(e.payload));
  await listen('menu:theme', (e) => updatePrefs({ theme: e.payload }));
  await listen('menu:find', openSearch);
  await listen('menu:export-html', exportHtml);
  await listen('menu:export-png', exportPng);
  await listen('menu:print', printDocument);
  await listen('notice', (e) => showToast(e.payload));
  await listen('menu:close-tab', () => {
    if (tabsState.tabs.length) closeTab(tabsState.active);
    else invoke('close_app_window').catch(() => {});
  });
  await listen('menu:tab-delta', (e) => cycleTab(e.payload));
}

/* Files handed to us by macOS (Finder "Open With", double-click) are queued
   on the Rust side because the webview may not exist yet when they arrive. */
async function drainPending() {
  try {
    const pending = await invoke('take_pending_files');
    for (const path of pending) {
      await invoke('open_path', { path });
    }
  } catch (e) {
    console.error(e);
  }
}

/* ---------- side panels (settings & history) ---------- */

const PANEL_BUTTONS = { settings: 'settings-btn', history: 'history-btn' };

function panelIsOpen(id) {
  return document.getElementById(id).classList.contains('open');
}

function setPanelOpen(id, open) {
  for (const panelId of Object.keys(PANEL_BUTTONS)) {
    const isThis = panelId === id && open;
    const panel = document.getElementById(panelId);
    panel.classList.toggle('open', isThis);
    panel.inert = !isThis;
  }
  if (id === 'history' && open) renderHistoryPanel();
}

function wirePanelChrome(id) {
  const panel = document.getElementById(id);
  const button = document.getElementById(PANEL_BUTTONS[id]);
  button.addEventListener('click', () => setPanelOpen(id, !panelIsOpen(id)));
  document.addEventListener('click', (e) => {
    if (panelIsOpen(id) && !panel.contains(e.target) && !button.contains(e.target)) {
      setPanelOpen(id, false);
    }
  });
}

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    setPanelOpen('settings', false); /* closes every panel */
    closeSearch();
  }
});

/* ⌘← / ⌘→ cycle tabs, unless a form control has focus. */
document.addEventListener('keydown', (e) => {
  if (!e.metaKey || e.shiftKey || e.altKey || e.ctrlKey) return;
  const tag = (e.target.tagName || '').toLowerCase();
  if (tag === 'input' || tag === 'select' || tag === 'textarea') return;
  if (e.key === 'ArrowLeft') {
    e.preventDefault();
    cycleTab(-1);
  } else if (e.key === 'ArrowRight') {
    e.preventDefault();
    cycleTab(1);
  }
});

/* ---------- settings panel ---------- */

function wireSettings() {
  wirePanelChrome('settings');

  const bodySelect = document.getElementById('pref-body-font');
  const codeSelect = document.getElementById('pref-code-font');
  invoke('list_fonts')
    .then((families) => {
      for (const family of families) {
        bodySelect.add(new Option(family, family));
        codeSelect.add(new Option(family, family));
      }
      syncControls();
    })
    .catch((e) => console.error('Could not list fonts:', e));

  bodySelect.addEventListener('change', () => updatePrefs({ bodyFont: bodySelect.value }));
  codeSelect.addEventListener('change', () => updatePrefs({ codeFont: codeSelect.value }));

  document.getElementById('size-down').addEventListener('click', () => changeFontSize(-1));
  document.getElementById('size-up').addEventListener('click', () => changeFontSize(1));

  document.querySelectorAll('input[name="theme"]').forEach((radio) => {
    radio.addEventListener('change', () => updatePrefs({ theme: radio.value }));
  });

  document.querySelectorAll('#accents button').forEach((swatch) => {
    swatch.addEventListener('click', () => updateModeTheme({ accent: swatch.dataset.accent }));
  });

  /* Custom colors edit the palette of whichever appearance is showing. */
  document.getElementById('color-bg').addEventListener('input', (e) => {
    const dark = effectiveTheme() === 'dark';
    updateModeTheme(dark ? { darkBg: e.target.value } : { lightBg: e.target.value });
  });
  document.getElementById('color-ink').addEventListener('input', (e) => {
    const dark = effectiveTheme() === 'dark';
    updateModeTheme(dark ? { darkInk: e.target.value } : { lightInk: e.target.value });
  });

  /* Theme presets. */
  document.getElementById('theme-select').addEventListener('change', (e) => {
    const name = e.target.value;
    const saved = prefs.savedThemes[name];
    if (saved) updateModeTheme({ ...saved, name });
  });
  document.getElementById('theme-save').addEventListener('click', () => {
    const input = document.getElementById('theme-name');
    const name = input.value.trim();
    if (!name) {
      showToast('Give the theme a name first');
      return;
    }
    const { accent, lightBg, lightInk, darkBg, darkInk } = currentModeTheme();
    prefs.savedThemes[name] = { accent, lightBg, lightInk, darkBg, darkInk };
    input.value = '';
    updateModeTheme({ name });
    showToast(`Saved theme “${name}”`);
  });
  document.getElementById('theme-reset').addEventListener('click', async () => {
    const mode = prefs.theme;
    const confirmed = await invoke('confirm_dialog', {
      title: 'Reset Theme?',
      message: `This resets the ${MODE_LABELS[mode]} appearance profile to MarkView's defaults. Saved themes are kept.`,
      confirmLabel: 'Reset',
    }).catch(() => false);
    if (!confirmed) return;
    prefs.modeThemes[mode] = { ...DEFAULT_THEME };
    applyPrefs();
    savePrefs();
  });

  document.addEventListener('prefs-applied', syncControls);
  syncControls();
}

const MODE_LABELS = { system: 'System', light: 'Light', dark: 'Dark' };

function syncControls() {
  const bodySelect = document.getElementById('pref-body-font');
  const codeSelect = document.getElementById('pref-code-font');
  bodySelect.value = prefs.bodyFont;
  if (bodySelect.selectedIndex === -1) bodySelect.value = '';
  codeSelect.value = prefs.codeFont;
  if (codeSelect.selectedIndex === -1) codeSelect.value = '';
  document.getElementById('size-label').textContent = prefs.fontSize;
  document.querySelectorAll('input[name="theme"]').forEach((radio) => {
    radio.checked = radio.value === prefs.theme;
  });
  const modeTheme = currentModeTheme();
  document.querySelectorAll('#accents button').forEach((swatch) => {
    swatch.classList.toggle('selected', swatch.dataset.accent === modeTheme.accent);
  });

  const appearance = effectiveTheme();
  const custom = customColors(appearance);
  document.getElementById('color-scope').textContent =
    appearance === 'dark' ? '(dark)' : '(light)';
  document.getElementById('color-bg').value = custom.bg || THEME_DEFAULTS[appearance].bg;
  document.getElementById('color-ink').value = custom.ink || THEME_DEFAULTS[appearance].ink;

  document.getElementById('theme-scope').textContent = `— ${MODE_LABELS[prefs.theme]} mode`;
  const select = document.getElementById('theme-select');
  const status = new Option(
    themeIsDefault(modeTheme) && !modeTheme.name ? 'Default' : 'Custom',
    ''
  );
  status.disabled = true;
  select.replaceChildren(
    status,
    ...Object.keys(prefs.savedThemes)
      .sort()
      .map((name) => new Option(name, name))
  );
  select.value = modeTheme.name && prefs.savedThemes[modeTheme.name] ? modeTheme.name : '';
}

/* ---------- history ---------- */

let historyExpanded = false;
const RECENT_COUNT = 8;

function wireHistory() {
  wirePanelChrome('history');
  document.getElementById('history-toggle').addEventListener('click', () => {
    historyExpanded = !historyExpanded;
    renderHistoryPanel();
  });
  document.getElementById('history-clear').addEventListener('click', () => {
    invoke('clear_history').catch(() => {}); /* Rust shows the confirmation */
  });
}

async function fetchHistory() {
  try {
    return await invoke('get_history');
  } catch (e) {
    console.error('Could not load history:', e);
    return [];
  }
}

function historyItem(entry) {
  const item = document.createElement('button');
  item.type = 'button';
  item.className = 'history-item';
  item.title = entry.path;

  const name = document.createElement('span');
  name.className = 'history-name';
  name.textContent = entry.name;
  item.appendChild(name);

  const path = document.createElement('span');
  path.className = 'history-path';
  path.textContent = entry.path.replace(/^\/Users\/[^/]+/, '~');
  item.appendChild(path);

  item.addEventListener('click', () => {
    setPanelOpen('history', false);
    invoke('open_path', { path: entry.path }).catch(() => {});
  });
  return item;
}

async function renderHistoryPanel() {
  const entries = await fetchHistory();
  const list = document.getElementById('history-list');
  const toggle = document.getElementById('history-toggle');
  const clear = document.getElementById('history-clear');

  if (!entries.length) {
    const empty = document.createElement('p');
    empty.className = 'history-empty';
    empty.textContent = 'Files you open will appear here.';
    list.replaceChildren(empty);
    toggle.hidden = true;
    clear.hidden = true;
    return;
  }

  const shown = historyExpanded ? entries : entries.slice(0, RECENT_COUNT);
  list.replaceChildren(...shown.map(historyItem));
  list.classList.toggle('expanded', historyExpanded);

  toggle.hidden = entries.length <= RECENT_COUNT;
  toggle.textContent = historyExpanded
    ? 'Show recent'
    : `Show all (${entries.length})`;
  clear.hidden = !historyExpanded;
}

async function refreshWelcomeRecent() {
  const container = document.getElementById('welcome-recent');
  const entries = (await fetchHistory()).slice(0, 5);
  container.hidden = !entries.length;
  if (!entries.length) return;
  const ul = container.querySelector('ul');
  ul.replaceChildren(
    ...entries.map((entry) => {
      const li = document.createElement('li');
      li.appendChild(historyItem(entry));
      return li;
    })
  );
}

/* ---------- opening files ---------- */

const OPENABLE = /\.(md|markdown|mdown|mkd|txt)$/i;

function wireDragDrop() {
  document.getElementById('open-btn').addEventListener('click', () => {
    invoke('open_file_dialog').catch((e) => showToast(String(e)));
  });

  const overlay = document.getElementById('drop-overlay');
  let lastDrop = { key: '', time: 0 };

  window.__TAURI__.webview.getCurrentWebview().onDragDropEvent((event) => {
    const { type } = event.payload;
    if (type === 'over') return;
    if (type === 'enter') {
      if ((event.payload.paths || []).some((p) => OPENABLE.test(p))) {
        overlay.hidden = false;
      }
      return;
    }
    overlay.hidden = true;
    if (type !== 'drop') return;

    const paths = (event.payload.paths || []).filter((p) => OPENABLE.test(p));
    if (!paths.length) return;
    /* Tauri #14134: drop events can fire twice — ignore an identical drop
       arriving within a beat of the last one. */
    const key = paths.join('|');
    const now = Date.now();
    if (key === lastDrop.key && now - lastDrop.time < 400) return;
    lastDrop = { key, time: now };
    for (const path of paths) invoke('open_path', { path }).catch(() => {});
  });
}

/* ---------- export & print ---------- */

function escapeHtmlAttr(value) {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
}

function exportBaseName() {
  return currentTab().name.replace(/\.(md|markdown|mdown|mkd|txt)$/i, '');
}

async function buildExportHtml() {
  const tab = currentTab();
  const appearance = effectiveTheme();
  const [hljsCss, themesCss, appCss] = await Promise.all([
    fetch(appearance === 'dark' ? 'vendor/github-dark.min.css' : 'vendor/github.min.css').then((r) => r.text()),
    fetch('css/themes.css').then((r) => r.text()),
    fetch('css/app.css').then((r) => r.text()),
  ]);
  const root = document.documentElement;
  const doc = document.getElementById('doc');
  return [
    '<!doctype html>',
    `<html lang="en" data-theme="${appearance}" data-accent="${root.dataset.accent}"` +
      ` style="${escapeHtmlAttr(root.getAttribute('style') || '')}">`,
    '<head>',
    '<meta charset="utf-8" />',
    '<meta name="viewport" content="width=device-width, initial-scale=1" />',
    `<title>${escapeHtmlAttr(tab.name)}</title>`,
    `<style>${hljsCss}</style>`,
    `<style>${themesCss}</style>`,
    `<style>${appCss}</style>`,
    '<style>#doc { display: block; }</style>',
    '</head>',
    '<body>',
    `<article id="doc">${doc.innerHTML}</article>`,
    '</body>',
    '</html>',
  ].join('\n');
}

async function exportHtml() {
  if (!currentTab()) {
    showToast('Open a document first');
    return;
  }
  try {
    const html = await buildExportHtml();
    await invoke('export_html', { suggestedName: exportBaseName() + '.html', html });
  } catch (e) {
    showToast(`Export failed: ${e}`);
  }
}

async function exportPng() {
  if (!currentTab()) {
    showToast('Open a document first');
    return;
  }
  const estimated = Math.round(
    document.documentElement.scrollHeight * (window.devicePixelRatio || 2)
  );
  if (estimated > 30000) {
    const confirmed = await invoke('confirm_dialog', {
      title: 'Large Image',
      message:
        `This document will produce a PNG roughly ${estimated.toLocaleString()} pixels tall. ` +
        'Very tall images can fail to open in some apps. Export anyway?',
      confirmLabel: 'Export Anyway',
    }).catch(() => false);
    if (!confirmed) return;
  }
  try {
    const html = await buildExportHtml();
    await invoke('export_png', {
      suggestedName: exportBaseName() + '.png',
      html,
      width: Math.round(window.innerWidth),
    });
  } catch (e) {
    showToast(`Export failed: ${e}`);
  }
}

function printDocument() {
  if (!currentTab()) {
    showToast('Open a document first');
    return;
  }
  /* Paper wants the light palette; restore once printing is done. */
  setAppearanceOverride('light');
  let restored = false;
  const restore = () => {
    if (restored) return;
    restored = true;
    setAppearanceOverride(null);
  };
  window.addEventListener('afterprint', restore, { once: true });
  setTimeout(() => window.print(), 60); /* let the palette repaint first */
  setTimeout(restore, 60000); /* fallback if afterprint never fires */
}

/* ---------- document context menu ---------- */

function wireContextMenu() {
  const menu = document.getElementById('ctxmenu');
  let targetImg = null;
  let targetText = '';

  document.querySelector('main').addEventListener('contextmenu', (e) => {
    if (!currentTab()) return; /* welcome screen — nothing to edit */
    e.preventDefault();
    targetImg = e.target.closest('img');
    /* macOS WebKit selects the word under the pointer before this event
       fires, so a live selection is the norm on text, not a deliberate act. */
    const selection = window.getSelection();
    targetText = !targetImg && selection ? selection.toString() : '';
    document.getElementById('ctxmenu-img-items').hidden = !targetImg;
    document.getElementById('ctxmenu-text-items').hidden = !targetText.trim();
    menu.hidden = false;
    menu.style.left = `${Math.min(e.clientX, window.innerWidth - menu.offsetWidth - 8)}px`;
    menu.style.top = `${Math.min(e.clientY, window.innerHeight - menu.offsetHeight - 8)}px`;
  });
  menu.addEventListener('contextmenu', (e) => e.preventDefault());
  /* Don't let clicks on the menu collapse the document selection. */
  menu.addEventListener('mousedown', (e) => e.preventDefault());

  const hide = () => {
    menu.hidden = true;
  };
  document.addEventListener('click', hide);
  document.addEventListener('scroll', hide, true);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') hide();
  });

  document.getElementById('ctxmenu-copytext').addEventListener('click', async () => {
    const selection = window.getSelection();
    /* execCommand copies the live selection with rich-text flavors; fall
       back to plain text captured when the menu opened. */
    if (selection && !selection.isCollapsed && document.execCommand('copy')) return;
    try {
      await navigator.clipboard.writeText(targetText);
    } catch (e) {
      showToast(`Could not copy: ${e}`);
    }
  });

  document.getElementById('ctxmenu-edit').addEventListener('click', () => {
    const tab = currentTab();
    if (!tab) return;
    invoke('edit_file', { path: tab.path }).catch((e) => showToast(String(e)));
  });

  document.getElementById('ctxmenu-save').addEventListener('click', async () => {
    if (!targetImg) return;
    try {
      const dataUrl = await imageDataUrl(targetImg);
      await invoke('save_image', {
        dataUrl,
        suggestedName: imageSuggestedName(targetImg, dataUrl),
      });
    } catch (e) {
      showToast(`Could not save image: ${e}`);
    }
  });

  document.getElementById('ctxmenu-copy').addEventListener('click', async () => {
    if (!targetImg) return;
    try {
      const blob = await imagePngBlob(targetImg);
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      showToast('Image copied');
    } catch (e) {
      showToast(`Could not copy image: ${e}`);
    }
  });
}

async function imageDataUrl(img) {
  const src = img.currentSrc || img.src;
  if (src.startsWith('data:')) return src;
  const blob = await (await fetch(src)).blob();
  return await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error('could not read image'));
    reader.readAsDataURL(blob);
  });
}

async function imagePngBlob(img) {
  const canvas = document.createElement('canvas');
  canvas.width = img.naturalWidth;
  canvas.height = img.naturalHeight;
  canvas.getContext('2d').drawImage(img, 0, 0);
  return await new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('could not encode image'))), 'image/png')
  );
}

function imageSuggestedName(img, dataUrl) {
  const alt = (img.getAttribute('alt') || '')
    .trim()
    .replace(/[^\w\- ]+/g, '')
    .slice(0, 40);
  const mime = (/^data:([^;,]+)/.exec(dataUrl) || [])[1] || 'image/png';
  const ext =
    {
      'image/png': 'png',
      'image/jpeg': 'jpg',
      'image/gif': 'gif',
      'image/webp': 'webp',
      'image/svg+xml': 'svg',
    }[mime] || 'png';
  return `${alt || 'image'}.${ext}`;
}

/* ---------- toast ---------- */

let toastTimer = null;

function showToast(message) {
  const toast = document.getElementById('toast');
  toast.textContent = message;
  toast.hidden = false;
  requestAnimationFrame(() => toast.classList.add('show'));
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toast.classList.remove('show');
    toastTimer = setTimeout(() => {
      toast.hidden = true;
    }, 220);
  }, 3200);
}
