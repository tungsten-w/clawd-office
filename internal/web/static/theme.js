'use strict';
// Light, dark, or like the browser (the default). Loaded in the <head>,
// before the page is drawn, so that it never flashes in the other colours.
// The choice is kept in this browser, for the office and the dialogue page.
(() => {
  const KEY = 'clawd-theme', root = document.documentElement, sun = matchMedia('(prefers-color-scheme: light)');
  const MODES = {
    auto: ['M8 1a7 7 0 1 0 0 14A7 7 0 0 0 8 1 M8 1v14A7 7 0 0 1 8 1', 'Auto', 'Same as the browser'],
    light: ['M8 4.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 1 0 0-7 M8 0v2m0 12v2M0 8h2m12 0h2M2 2l2 2m8 8 2 2M2 14l2-2m8-8 2-2', 'Light', 'Light theme'],
    dark: ['M14.5 10A7 7 0 0 1 6 1.5 7 7 0 1 0 14.5 10Z', 'Dark', 'Dark theme'],
  };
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
        b.type = 'button'; b.dataset.mode = m; b.title = title; b.setAttribute('aria-label', name + ' theme');
        b.innerHTML = `<svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" stroke="currentColor" stroke-width="1.4" fill="${m === 'auto' ? 'currentColor' : 'none'}" fill-rule="evenodd"><path d="${icon}"/></svg>`;
        // A phone shows only the current one (navigation.css): a tap goes to the next.
        b.addEventListener('click', () => {
          const all = Object.keys(MODES), alone = [...box.children].filter((x) => x.offsetParent).length === 1;
          choose(alone ? all[(all.indexOf(m) + 1) % all.length] : m);
          if (alone) box.querySelector('[aria-pressed=true]').focus();
        });
        box.append(b);
      }
    }
    apply();
  });
})();
