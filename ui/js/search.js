'use strict';

/* In-document search using the CSS Custom Highlight API: no DOM mutation,
   so it composes cleanly with tab switches and auto-reload. */

const searchState = { open: false, query: '', ranges: [], current: -1 };

function searchBar() {
  return document.getElementById('searchbar');
}

function searchInput() {
  return document.getElementById('search-input');
}

function openSearch() {
  searchState.open = true;
  searchBar().hidden = false;
  const input = searchInput();
  input.focus();
  input.select();
  if (input.value) runSearch(input.value, { jump: false });
}

function closeSearch() {
  searchState.open = false;
  searchBar().hidden = true;
  clearSearchHighlights();
  searchState.ranges = [];
  searchState.current = -1;
}

function clearSearchHighlights() {
  if (window.CSS && CSS.highlights) {
    CSS.highlights.delete('mv-search');
    CSS.highlights.delete('mv-search-current');
  }
}

function collectMatches(query) {
  const doc = document.getElementById('doc');
  const ranges = [];
  if (!query || doc.hidden) return ranges;
  const needle = query.toLowerCase();
  const walker = document.createTreeWalker(doc, NodeFilter.SHOW_TEXT);
  let node;
  while ((node = walker.nextNode())) {
    const haystack = node.data.toLowerCase();
    let from = 0;
    let at;
    while ((at = haystack.indexOf(needle, from)) !== -1) {
      const range = new Range();
      range.setStart(node, at);
      range.setEnd(node, at + needle.length);
      ranges.push(range);
      from = at + needle.length;
    }
  }
  return ranges;
}

function runSearch(query, opts = {}) {
  searchState.query = query;
  searchState.ranges = collectMatches(query);
  searchState.current = searchState.ranges.length ? 0 : -1;
  paintSearch();
  if (opts.jump !== false && searchState.current >= 0) {
    scrollToMatch(searchState.current);
  }
  updateSearchCount();
}

function paintSearch() {
  clearSearchHighlights();
  if (!(window.CSS && CSS.highlights) || !searchState.ranges.length) return;
  CSS.highlights.set('mv-search', new Highlight(...searchState.ranges));
  if (searchState.current >= 0) {
    CSS.highlights.set(
      'mv-search-current',
      new Highlight(searchState.ranges[searchState.current])
    );
  }
}

function stepSearch(delta) {
  const count = searchState.ranges.length;
  if (!count) return;
  searchState.current = (searchState.current + delta + count) % count;
  paintSearch();
  scrollToMatch(searchState.current);
  updateSearchCount();
}

function scrollToMatch(index) {
  const rect = searchState.ranges[index].getBoundingClientRect();
  window.scrollBy({ top: rect.top - window.innerHeight * 0.35 });
}

function updateSearchCount() {
  const label = document.getElementById('search-count');
  if (!searchState.query) {
    label.textContent = '';
  } else if (!searchState.ranges.length) {
    label.textContent = '0';
  } else {
    label.textContent = `${searchState.current + 1}/${searchState.ranges.length}`;
  }
}

/* Called by render.js after #doc's content is replaced (tab switch or
   auto-reload) so stale Ranges never linger. */
function refreshSearchAfterContentChange() {
  if (!searchState.open) return;
  const previous = searchState.current;
  searchState.ranges = collectMatches(searchState.query);
  searchState.current = searchState.ranges.length
    ? Math.min(Math.max(previous, 0), searchState.ranges.length - 1)
    : -1;
  paintSearch();
  updateSearchCount();
}

function wireSearch() {
  const input = searchInput();
  input.addEventListener('input', () => runSearch(input.value));
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      stepSearch(e.shiftKey ? -1 : 1);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      closeSearch();
    }
  });
  document.getElementById('search-prev').addEventListener('click', () => stepSearch(-1));
  document.getElementById('search-next').addEventListener('click', () => stepSearch(1));
  document.getElementById('search-close').addEventListener('click', closeSearch);

  /* Fallback for when the webview sees the keystroke before the menu. */
  document.addEventListener('keydown', (e) => {
    if (e.metaKey && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'f') {
      e.preventDefault();
      openSearch();
    }
  });
}
