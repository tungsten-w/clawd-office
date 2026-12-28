'use strict';
// Light, dark, or like the browser (the default). Loaded in the <head>,
// before the page is drawn, so that it never flashes in the other colours.
// The choice is kept in this browser, for the office and the dialogue page.
(() => {
  const KEY = 'clawd-theme', root = document.documentElement, sun = matchMedia('(prefers-color-scheme: light)');
  const MODES = { auto: ['🌗', 'Auto', 'Same as the browser'], light: ['☀️', 'Light', 'Light theme'], dark: ['🌙', 'Dark', 'Dark theme'] };
  let mode = 'auto';
  const read = () => { try { const m = localStorage.getItem(KEY); return MODES[m] ? m : 'auto'; } catch (_) { return mode; } };
  function apply() {
    const theme = mode === 'auto' ? (sun.matches ? 'light' : 'dark') : mode;
    root.dataset.theme = theme;
    document.querySelector('meta[name=theme-color]')?.setAttribute('content', theme === 'light' ? '#f4f2ec' : '#11121b');
    for (const b of document.querySelectorAll('.theme button')) b.setAttribute('aria-pressed', b.dataset.mode === mode);
  }
  function choose(m) {
    mode = m;
    try { localStorage.setItem(KEY, m); } catch (_) { /* private mode: kept for this page */ }
    apply();
  }
  mode = read(); apply();
  sun.addEventListener('change', apply);
  addEventListener('storage', (e) => { if (e.key === KEY || e.key === null) { mode = read(); apply(); } }); // the other tabs follow
  document.addEventListener('DOMContentLoaded', () => {
    for (const box of document.querySelectorAll('.theme')) {
      box.setAttribute('role', 'group'); box.setAttribute('aria-label', 'Colours of the page');
      for (const [m, [icon, name, title]] of Object.entries(MODES)) {
        const b = document.createElement('button');
        b.type = 'button'; b.dataset.mode = m; b.title = title; b.setAttribute('aria-label', name + ' theme'); b.textContent = icon;
        b.addEventListener('click', () => choose(m));
        box.append(b);
      }
    }
    apply();
  });
})();
