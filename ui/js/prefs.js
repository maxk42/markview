'use strict';

const { invoke } = window.__TAURI__.core;

/* A "theme" bundles the appearance knobs: accent plus optional custom
   background/text colors for each palette. Each appearance MODE (system,
   light, dark) carries its own live theme, so modes can look different.
   Saved themes are named snapshots the user can apply to any mode. */

const DEFAULT_THEME = Object.freeze({
  name: '', /* '' = not a saved theme (Default or Custom) */
  accent: 'indigo',
  lightBg: '',
  lightInk: '',
  darkBg: '',
  darkInk: '',
});

const DEFAULT_PREFS = Object.freeze({
  bodyFont: '',
  codeFont: '',
  fontSize: 17,
  theme: 'system',
  modeThemes: {
    system: { ...DEFAULT_THEME },
    light: { ...DEFAULT_THEME },
    dark: { ...DEFAULT_THEME },
  },
  savedThemes: {}, /* name -> theme snapshot (without `name`) */
  session: { files: [], active: -1 }, /* open tabs, restored on launch */
});

/* Built-in palette anchors; used to fill the color wells when no custom
   color is set. Keep in sync with css/themes.css. */
const THEME_DEFAULTS = Object.freeze({
  light: { bg: '#fbfbfa', ink: '#23272e' },
  dark: { bg: '#1b1e24', ink: '#e3e5e8' },
});

const MIN_FONT_SIZE = 12;
const MAX_FONT_SIZE = 28;

let prefs = structuredClone(DEFAULT_PREFS);
const darkMedia = window.matchMedia('(prefers-color-scheme: dark)');

/* Transient appearance override, used while printing (paper wants the
   light palette regardless of the current mode). */
let appearanceOverride = null;

function setAppearanceOverride(value) {
  appearanceOverride = value;
  applyPrefs();
}

function effectiveTheme() {
  if (appearanceOverride) return appearanceOverride;
  if (prefs.theme === 'light' || prefs.theme === 'dark') return prefs.theme;
  return darkMedia.matches ? 'dark' : 'light';
}

function currentModeTheme() {
  return prefs.modeThemes[prefs.theme];
}

/* The custom colors of the current mode's theme for a resolved appearance. */
function customColors(appearance) {
  const theme = currentModeTheme();
  return appearance === 'dark'
    ? { bg: theme.darkBg, ink: theme.darkInk }
    : { bg: theme.lightBg, ink: theme.lightInk };
}

function themeIsDefault(theme) {
  return (
    theme.accent === DEFAULT_THEME.accent &&
    !theme.lightBg &&
    !theme.lightInk &&
    !theme.darkBg &&
    !theme.darkInk
  );
}

function applyPrefs() {
  const root = document.documentElement;
  root.style.setProperty(
    '--font-body',
    prefs.bodyFont
      ? `"${prefs.bodyFont}", ui-serif, Georgia, serif`
      : `ui-serif, "New York", Georgia, serif`
  );
  root.style.setProperty(
    '--font-mono',
    prefs.codeFont
      ? `"${prefs.codeFont}", ui-monospace, Menlo, monospace`
      : `ui-monospace, "SF Mono", Menlo, monospace`
  );
  root.style.setProperty('--font-size', `${prefs.fontSize}px`);

  const appearance = effectiveTheme();
  root.dataset.accent = currentModeTheme().accent;
  root.dataset.theme = appearance;
  document.getElementById('hljs-light').media = appearance === 'dark' ? 'not all' : 'all';
  document.getElementById('hljs-dark').media = appearance === 'dark' ? 'all' : 'not all';

  const custom = customColors(appearance);
  if (custom.bg) root.style.setProperty('--c-bg', custom.bg);
  else root.style.removeProperty('--c-bg');
  if (custom.ink) root.style.setProperty('--c-ink', custom.ink);
  else root.style.removeProperty('--c-ink');

  document.dispatchEvent(new CustomEvent('prefs-applied'));
}

/* Accepts whatever was stored (including the pre-profiles flat schema or
   null on first run) and produces the current shape. */
function normalizePrefs(stored) {
  const result = structuredClone(DEFAULT_PREFS);
  if (!stored || typeof stored !== 'object') return result;

  for (const key of ['bodyFont', 'codeFont', 'fontSize', 'theme']) {
    if (stored[key] !== undefined) result[key] = stored[key];
  }
  if (stored.session && Array.isArray(stored.session.files)) {
    result.session = {
      files: stored.session.files.filter((f) => f && typeof f.path === 'string'),
      active: typeof stored.session.active === 'number' ? stored.session.active : -1,
    };
  }
  if (stored.modeThemes && typeof stored.modeThemes === 'object') {
    for (const mode of ['system', 'light', 'dark']) {
      result.modeThemes[mode] = { ...DEFAULT_THEME, ...(stored.modeThemes[mode] || {}) };
    }
    result.savedThemes = { ...(stored.savedThemes || {}) };
  } else if (stored.accent || stored.lightBg || stored.darkBg || stored.lightInk || stored.darkInk) {
    /* Legacy flat schema: seed every mode with the old settings. */
    const legacy = {
      ...DEFAULT_THEME,
      accent: stored.accent || DEFAULT_THEME.accent,
      lightBg: stored.lightBg || '',
      lightInk: stored.lightInk || '',
      darkBg: stored.darkBg || '',
      darkInk: stored.darkInk || '',
    };
    for (const mode of ['system', 'light', 'dark']) {
      result.modeThemes[mode] = { ...legacy };
    }
  }
  return result;
}

async function loadPrefs() {
  try {
    prefs = normalizePrefs(await invoke('get_prefs'));
  } catch (e) {
    console.error('Could not load preferences:', e);
  }
  applyPrefs();
}

let saveTimer = null;
function savePrefs() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    invoke('set_prefs', { prefs }).catch((e) =>
      console.error('Could not save preferences:', e)
    );
  }, 150);
}

function updatePrefs(patch) {
  Object.assign(prefs, patch);
  applyPrefs();
  savePrefs();
}

/* Edit the current mode's live theme; manual edits detach it from any
   saved theme name unless the patch itself assigns one. */
function updateModeTheme(patch) {
  const theme = currentModeTheme();
  Object.assign(theme, patch);
  if (!('name' in patch)) theme.name = '';
  applyPrefs();
  savePrefs();
}

function changeFontSize(delta) {
  const fontSize =
    delta === 0
      ? DEFAULT_PREFS.fontSize
      : Math.min(MAX_FONT_SIZE, Math.max(MIN_FONT_SIZE, prefs.fontSize + delta));
  updatePrefs({ fontSize });
}

darkMedia.addEventListener('change', () => {
  if (prefs.theme === 'system') applyPrefs();
});
