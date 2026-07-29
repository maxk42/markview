'use strict';

/* Open documents as tabs. Each tab keeps its rendered HTML and scroll
   position; #doc is a single surface whose content is swapped on switch. */
const tabsState = { tabs: [], active: -1 };

function tabIndexByPath(path) {
  return tabsState.tabs.findIndex((t) => t.path === path);
}

/* Persist the open-tab list so a fresh launch can restore it. */
function saveSession() {
  prefs.session = {
    files: tabsState.tabs.map((t) => ({ path: t.path, scroll: Math.round(t.scroll) })),
    active: tabsState.active,
  };
  savePrefs();
}

function currentTab() {
  return tabsState.tabs[tabsState.active] || null;
}

/* Entry point for the Rust "file-opened" event. */
function showDocument(payload) {
  const existing = tabIndexByPath(payload.path);
  if (existing >= 0) {
    const tab = tabsState.tabs[existing];
    tab.html = payload.html;
    tab.name = payload.name;
    if (existing === tabsState.active) tab.scroll = window.scrollY;
    activateTab(existing);
  } else {
    tabsState.tabs.push({
      path: payload.path,
      name: payload.name,
      html: payload.html,
      scroll: 0,
    });
    invoke('watch_file', { path: payload.path }).catch(() => {});
    activateTab(tabsState.tabs.length - 1, { animate: true });
  }
}

function activateTab(index, opts = {}) {
  const previous = currentTab();
  if (previous && tabsState.active !== index) previous.scroll = window.scrollY;

  tabsState.active = index;
  const tab = tabsState.tabs[index];
  const doc = document.getElementById('doc');
  document.getElementById('welcome').hidden = true;
  doc.hidden = false;
  doc.innerHTML = tab.html;
  decorateCodeBlocks(doc);
  refreshSearchAfterContentChange();
  restoreScroll(tab.scroll);
  invoke('set_window_title', { title: `${tab.name} — MarkView` }).catch(() => {});
  if (opts.animate) {
    doc.classList.remove('appear');
    void doc.offsetWidth;
    doc.classList.add('appear');
  }
  renderTabBar();
  saveSession();
}

/* Entry point for the Rust "file-changed" watcher event. */
function applyFileChange(payload) {
  const index = tabIndexByPath(payload.path);
  if (index < 0) return;
  const tab = tabsState.tabs[index];
  tab.html = payload.html;
  tab.name = payload.name;
  if (index === tabsState.active) {
    const scroll = window.scrollY;
    const doc = document.getElementById('doc');
    doc.innerHTML = tab.html;
    decorateCodeBlocks(doc);
    refreshSearchAfterContentChange();
    restoreScroll(scroll);
    invoke('set_window_title', { title: `${tab.name} — MarkView` }).catch(() => {});
  }
  renderTabBar();
}

function restoreScroll(target) {
  requestAnimationFrame(() => {
    const max = document.documentElement.scrollHeight - window.innerHeight;
    window.scrollTo(0, Math.min(target, Math.max(0, max)));
  });
}

function closeTab(index) {
  const [closed] = tabsState.tabs.splice(index, 1);
  if (closed) invoke('unwatch_file', { path: closed.path }).catch(() => {});

  if (!tabsState.tabs.length) {
    tabsState.active = -1;
    document.getElementById('doc').hidden = true;
    document.getElementById('welcome').hidden = false;
    invoke('set_window_title', { title: 'MarkView' }).catch(() => {});
    closeSearch();
    refreshWelcomeRecent();
    renderTabBar();
    saveSession();
    return;
  }
  if (index < tabsState.active) {
    tabsState.active -= 1;
    renderTabBar();
    saveSession();
  } else if (index === tabsState.active) {
    tabsState.active = -1; /* the tab it pointed at is gone */
    activateTab(Math.min(index, tabsState.tabs.length - 1));
  } else {
    renderTabBar();
    saveSession();
  }
}

function cycleTab(delta) {
  const count = tabsState.tabs.length;
  if (count < 2) return;
  activateTab((tabsState.active + delta + count) % count);
}

function renderTabBar() {
  const bar = document.getElementById('tabbar');
  const show = tabsState.tabs.length >= 2;
  bar.hidden = !show;
  document.body.classList.toggle('has-tabs', show);
  if (!show) {
    bar.replaceChildren();
    return;
  }
  bar.replaceChildren(
    ...tabsState.tabs.map((tab, index) => {
      const el = document.createElement('button');
      el.type = 'button';
      el.className = 'tab' + (index === tabsState.active ? ' active' : '');
      el.title = tab.path;

      const label = document.createElement('span');
      label.className = 'tab-name';
      label.textContent = tab.name;
      el.appendChild(label);

      const close = document.createElement('span');
      close.className = 'tab-close';
      close.setAttribute('role', 'button');
      close.setAttribute('aria-label', `Close ${tab.name}`);
      close.textContent = '×';
      close.addEventListener('click', (e) => {
        e.stopPropagation();
        closeTab(index);
      });
      el.appendChild(close);

      el.addEventListener('click', () => activateTab(index));
      return el;
    })
  );
}

function decorateCodeBlocks(doc) {
  doc.querySelectorAll('pre > code').forEach((code) => {
    const match = /(?:^|\s)language-([\w+-]+)/.exec(code.className);
    if (!match) return;
    code.parentElement.dataset.lang = match[1];
    if (window.hljs) window.hljs.highlightElement(code);
  });
}

function wireDocumentLinks() {
  document.getElementById('doc').addEventListener('click', (event) => {
    const anchor = event.target.closest('a');
    if (!anchor) return;
    const href = anchor.getAttribute('href') || '';
    if (href.startsWith('#')) return; /* in-page anchors scroll natively */
    event.preventDefault();
    if (/^(https?:|mailto:)/.test(href)) {
      invoke('open_external', { url: href }).catch((e) => showToast(String(e)));
    } else if (/\.(md|markdown|mdown|mkd)(#.*)?$/i.test(href)) {
      invoke('open_path', {
        path: href.replace(/#.*$/, ''),
        base: currentTab() ? currentTab().path : null,
      }).catch(() => {}); /* failure surfaces via the file-error event */
    } else {
      showToast('Only Markdown files and web links open from documents');
    }
  });
}
