/* ==========================================================================
   Rishit's Stereo — player logic
   ========================================================================== */
(() => {
  'use strict';

  const $  = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const PHONE = window.matchMedia('(max-width: 900px), (hover: none) and (pointer: coarse)');

  /* ----------------------------- tiny storage ----------------------------- */
  const store = {
    get(k, d) { try { const v = localStorage.getItem('stereo.' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem('stereo.' + k, JSON.stringify(v)); } catch (e) { /* private mode etc. */ } }
  };

  /* ------------------------------ constants ------------------------------- */
  const COL_TITLES = {
    all: 'All Tracks', phonk: 'Phonk', english: 'English & Other', hindi: 'Hindi/Gujarati',
    instrumental: 'Instrumental', devotional: 'Devotional', recent: 'Recently Played', liked: 'Liked Songs', offline: 'Offline Songs'
  };
  const CAT_GENRE = { phonk: 'Phonk', english: 'English', hindi: 'Hindi/Gujarati', instrumental: 'Instrumental', devotional: 'Devotional' };
  const EMPTY_MSG = {
    recent: 'Nothing played yet — songs you play will show up here.',
    liked: 'No liked songs yet — tap the heart on any song to add it here.',
    offline: 'No offline songs yet — use the download button on a song to save it for offline playback.',
    search: 'No songs match your search.',
    cat: 'No songs in this collection yet. Use “Add song” to upload one.'
  };

  /* ------------------------------- library -------------------------------- */
  /* songs.js uses paths like tracks/X.mp3. window.TRACK_BASE (set in songs.js) says where the mp3 files really are.
     Inside the Android/desktop apps relative paths are loaded from the website. */
  const SITE = 'https://rishit-1010.github.io/Stereo/';
  const TRACK_BASE = String(window.TRACK_BASE || '');
  const toUrl = u => {
    if (/^(https?:)?\/\//.test(u)) return u;
    const p = TRACK_BASE ? TRACK_BASE.replace(/\/?$/, '/') + u.replace(/^tracks\//, '') : u;
    return (/^(https?:)?\/\//.test(p) || !(window.StereoAndroid || window.stereoDesktop)) ? p : SITE + p;
  };
  const defaults = (window.SONGS || []).map((s, i) => ({
    id: 'd' + String(i + 1).padStart(2, '0'),
    title: s.t, cat: s.c, genre: s.g,
    duration: s.d || 0,
    gain: s.n || 0, /* loudness offset in dB so every song plays at about the same level */
    src: toUrl(s.f),
    alt: s.r ? toUrl(s.r) : null, /* fallback link, tried once if the main file fails to load */
    user: false
  }));
  let userSongs = [];
  let lib = defaults.slice();
  let libMap = new Map();
  const byTitle = (a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: 'base', numeric: true });
  const rebuildLib = () => { lib = defaults.concat(userSongs).sort(byTitle); libMap = new Map(lib.map(s => [s.id, s])); };
  rebuildLib();

  /* -------------------------------- state --------------------------------- */
  const S = {
    col: 'all', query: '', view: 'list',
    queue: [], cur: null,
    originalQueue: [],
    liked: new Set(store.get('liked', [])),
    playlists: store.get('playlists', []),
    recent: store.get('recent', []),
    repeatMode: store.get('repeatMode', store.get('repeat', false) ? 'one' : 'off'),
    shuffle: !!store.get('shuffle', false),
    offline: new Set(store.get('offline', [])),
    crossfade: store.get('crossfade', true),
    vol: Math.min(1, Math.max(0, Number(store.get('vol', 0.9)))),
    muted: false
  };

  const app = $('#app');
  const audio = $('#audio');
  const listEl = $('#list');
  const listScroll = $('#listScroll');
  const emptyEl = $('#empty');

  /* ------------------------------- helpers -------------------------------- */
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmt = t => {
    if (!isFinite(t) || t < 0) t = 0;
    t = Math.floor(t);
    const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = t % 60;
    return h ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
  };
  const pad2 = n => String(n).padStart(2, '0');

  let toastTimer;
  function toast(msg, ms = 3200) {
    const el = $('#toast');
    el.textContent = msg; el.hidden = false;
    el.style.animation = 'none'; void el.offsetWidth; el.style.animation = '';
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, ms);
  }

  /* ------------------------------- theme ---------------------------------- */
  /* 18 themes. Each is just an accent colour + a mode; every other colour is derived from it in style.css.
     The logo and covers are the original SVG shapes, painted with the accent (CSS masks) — there are no image files.
     To add a theme: add one line here and one `[data-theme="id"] { --accent: ... }` line in style.css. */
  const THEMES = [
    { id: 'dark',         label: 'Lime',    mode: 'dark',  accent: '#abff00' },
    { id: 'dark-red',     label: 'Red',     mode: 'dark',  accent: '#ff5252' },
    { id: 'dark-orange',  label: 'Orange',  mode: 'dark',  accent: '#ff9440' },
    { id: 'dark-yellow',  label: 'Yellow',  mode: 'dark',  accent: '#f4ff00' },
    { id: 'dark-mint',    label: 'Mint',    mode: 'dark',  accent: '#2dffb8' },
    { id: 'dark-blue',    label: 'Blue',    mode: 'dark',  accent: '#5ccfff' },
    { id: 'dark-violet',  label: 'Violet',  mode: 'dark',  accent: '#c8a2ff' },
    { id: 'dark-pink',    label: 'Pink',    mode: 'dark',  accent: '#ff6fd0' },
    { id: 'dark-white',   label: 'White',   mode: 'dark',  accent: '#ffffff' },
    { id: 'light',        label: 'Navy',    mode: 'light', accent: '#000455' },
    { id: 'light-maroon', label: 'Maroon',  mode: 'light', accent: '#620817' },
    { id: 'light-rose',   label: 'Rose',    mode: 'light', accent: '#8e1d4f' },
    { id: 'light-yellow', label: 'Gold',    mode: 'light', accent: '#6e4c00' },
    { id: 'light-green',  label: 'Green',   mode: 'light', accent: '#07482b' },
    { id: 'light-teal',   label: 'Teal',    mode: 'light', accent: '#00505c' },
    { id: 'light-purple', label: 'Purple',  mode: 'light', accent: '#3b1074' },
    { id: 'light-black',  label: 'Black',   mode: 'light', accent: '#000000' },
    { id: 'light-rust',   label: 'Rust',    mode: 'light', accent: '#9a3412' }
  ];

  /* The cover's note shape — the path from the original Cover.svg (100 x 100) */
  const GLYPH_D = 'M44 75C40.975 75 38.3854 73.912 36.2313 71.7361C34.0771 69.5602 33 66.9444 33 63.8889C33 60.8333 34.0771 58.2176 36.2313 56.0417C38.3854 53.8657 40.975 52.7778 44 52.7778C45.0542 52.7778 46.0167 52.9167 46.8875 53.1944C47.8042 53.4259 48.675 53.7963 49.5 54.3056V25H66V36.1111H55V63.8889C55 66.9444 53.9229 69.5602 51.7687 71.7361C49.6146 73.912 47.025 75 44 75Z';
  const hexRgb = h => { const n = parseInt(h.slice(1), 16); return [n >> 16 & 255, n >> 8 & 255, n & 255]; };
  const mixHex = (a, b, k) => { const A = hexRgb(a), B = hexRgb(b); return '#' + A.map((v, i) => Math.round(v * k + B[i] * (1 - k)).toString(16).padStart(2, '0')).join(''); };
  const tileOf = t => t.mode === 'light' ? mixHex(t.accent, '#ffffff', .24) : mixHex(t.accent, '#000000', .15);

  /* lock-screen artwork + the browser-tab icon are drawn from the same shapes, in the current theme's colours */
  const ART = {};
  function buildArtwork(t) {
    if (ART[t.id] !== undefined) return;
    ART[t.id] = null;
    try {
      const c = document.createElement('canvas'); c.width = c.height = 512;
      const g = c.getContext('2d'), r = 51;
      g.fillStyle = tileOf(t);
      g.beginPath(); g.moveTo(r, 0); g.arcTo(512, 0, 512, 512, r); g.arcTo(512, 512, 0, 512, r); g.arcTo(0, 512, 0, 0, r); g.arcTo(0, 0, 512, 0, r); g.closePath(); g.fill();
      g.scale(5.12, 5.12); g.fillStyle = t.accent; g.fill(new Path2D(GLYPH_D));
      c.toBlob(b => { if (b) { ART[t.id] = URL.createObjectURL(b); updateMediaSession(); } }, 'image/png');
    } catch (e) {}
  }
  function setFavicon(t) {
    const el = document.getElementById('favicon'); if (!el) return;
    const svg = `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'><rect width='100' height='100' rx='22' fill='${tileOf(t)}'/><path transform='translate(49.5 50) scale(1.3) translate(-49.5 -50)' d='${GLYPH_D}' fill='${t.accent}'/></svg>`;
    el.type = 'image/x-icon';
    el.href = 'favicon.ico';
  }
  const THEME_BY_ID = new Map(THEMES.map(t => [t.id, t]));
  const themeBg = t => (t.mode === 'light' ? '#ffffff' : '#0a0a0a');
  const curTheme = () => THEME_BY_ID.get(document.documentElement.getAttribute('data-theme')) || THEMES[0];
  /* the theme the visitor picked (what is saved). Auto-change only ever shows other themes temporarily. */
  const savedThemeId = () => { const id = store.get('theme', 'dark'); return THEME_BY_ID.has(id) ? id : THEMES[0].id; };

  /* auto-change: while Now Playing is open and a song is playing, move to the next colour every AUTO_MS.
     FADE_MS is how long the colours take to blend (keep it in step with --fade in style.css). */
  const AUTO_MS = 25000, FADE_MS = 1800;
  const AUTO = { on: !!store.get('autoTheme', false), timer: null };

  /* picking (or hovering) a theme warms up its lock-screen artwork */
  function preloadTheme(t) { buildArtwork(t); }

  const themeBtn = $('#themeBtn'), themePop = $('#themeList'), themeScrim = $('#themeScrim');
  const phoneLayout = () => window.matchMedia('(max-width: 900px), (hover: none) and (pointer: coarse)').matches;

  function buildThemeMenu() {
    const group = (name, mode) =>
      `<div class="tm-group" role="group" aria-label="${name} themes"><p class="tm-head">${name.toUpperCase()}</p>` +
      THEMES.filter(t => t.mode === mode).map(t =>
        `<button type="button" class="tm-opt" role="option" aria-selected="false" data-theme-id="${t.id}">` +
        `<span class="sw" style="--sw-bg:${themeBg(t)};--sw-ac:${t.accent}"></span>` +
        `<span class="tm-label">${esc(t.label)}</span><svg class="ico tm-check" aria-hidden="true"><use href="#i-check"/></svg></button>`
      ).join('') + '</div>';
    themePop.innerHTML = '<p class="tm-title">Choose a theme</p>' + group('Dark', 'dark') + group('Light', 'light') +
      '<div class="tm-auto-wrap"><button type="button" class="tm-auto" id="autoThemeBtn" role="switch" aria-checked="false">' +
      '<span class="tm-auto-text"><span class="tm-auto-label">Auto-change theme</span>' +
      '<span class="tm-auto-sub">In Now Playing, every ' + Math.round(AUTO_MS / 1000) + ' s</span></span>' +
      '<span class="tm-switch" aria-hidden="true"></span></button></div>';
  }
  buildThemeMenu();
  function syncAutoUI() { const b = $('#autoThemeBtn'); if (b) b.setAttribute('aria-checked', String(AUTO.on)); }
  syncAutoUI();

  /* temp = true: a theme shown by auto-change. It is not saved, and the menu keeps ticking the theme the visitor picked. */
  function applyTheme(id, temp) {
    const t = THEME_BY_ID.get(id) || THEMES[0];
    document.documentElement.setAttribute('data-theme', t.id);
    const m = $('meta[name="theme-color"]');
    if (m) m.setAttribute('content', themeBg(t));
    preloadTheme(t);
    /* trigger button shows the current theme */
    $('#themeSw').style.cssText = `--sw-bg:${themeBg(t)};--sw-ac:${t.accent}`;
    $('#themeName').textContent = (t.mode === 'dark' ? 'Dark' : 'Light') + ' · ' + t.label;
    themeBtn.title = 'Theme: ' + t.label;
    themeBtn.setAttribute('aria-label', 'Choose theme. Current theme: ' + t.label);
    const marked = temp ? savedThemeId() : t.id;
    $$('.tm-opt', themePop).forEach(o => o.setAttribute('aria-selected', String(o.dataset.themeId === marked)));
    if (!temp) { setFavicon(t); updateMediaSession(); }
  }

  function placeThemePop() {
    if (phoneLayout()) { themePop.style.top = themePop.style.right = ''; return; } /* bottom sheet: CSS places it */
    const r = themeBtn.getBoundingClientRect();
    themePop.style.top = Math.round(r.bottom + 8) + 'px';
    themePop.style.right = Math.max(8, Math.round(window.innerWidth - r.right)) + 'px';
  }
  function setThemeMenu(open) {
    if (open === !themePop.hidden) return;
    themePop.hidden = !open;
    themeScrim.hidden = !open;
    themeBtn.setAttribute('aria-expanded', String(open));
    if (open) {
      placeThemePop();
      const sel = themePop.querySelector('.tm-opt[aria-selected="true"]') || themePop.querySelector('.tm-opt');
      if (sel) sel.focus({ preventScroll: true });
    }
    syncAutoTheme(); /* auto-change waits while the menu is open */
  }
  themeBtn.addEventListener('click', () => setThemeMenu(themePop.hidden));
  themePop.addEventListener('click', e => {
    if (e.target.closest('.tm-auto')) { setAutoTheme(!AUTO.on); return; } /* the menu stays open */
    const b = e.target.closest('.tm-opt'); if (!b) return;
    applyTheme(b.dataset.themeId); store.set('theme', b.dataset.themeId);
    setThemeMenu(false); themeBtn.focus({ preventScroll: true });
  });
  const warmTheme = e => { const b = e.target.closest && e.target.closest('.tm-opt'); if (b) preloadTheme(THEME_BY_ID.get(b.dataset.themeId)); };
  themePop.addEventListener('pointerover', warmTheme);
  themePop.addEventListener('focusin', warmTheme);
  document.addEventListener('pointerdown', e => {
    if (!themePop.hidden && !themePop.contains(e.target) && !themeBtn.contains(e.target)) setThemeMenu(false);
  });
  document.addEventListener('keydown', e => {
    if (themePop.hidden) return;
    if (e.key === 'Escape') { e.preventDefault(); setThemeMenu(false); themeBtn.focus({ preventScroll: true }); return; }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      const opts = $$('.tm-opt, .tm-auto', themePop); if (!opts.length) return;
      e.preventDefault();
      const i = opts.indexOf(document.activeElement);
      const next = e.key === 'ArrowDown' ? (i + 1) % opts.length : (i <= 0 ? opts.length - 1 : i - 1);
      opts[next].focus();
    }
  });
  window.addEventListener('resize', () => { if (!themePop.hidden) placeThemePop(); });

  /* ------------------------- auto-change theme ---------------------------- */
  /* Runs only while: the switch is on, Now Playing is open, a song is playing, the tab is visible and the theme menu
     is closed. It cycles through the themes of the current mode (dark stays dark, light stays light, so there is
     never a sudden flash between the two). Nothing is saved: leaving Now Playing, or switching it off, fades back
     to the theme the visitor picked. */
  const autoCanRun = () => AUTO.on && S.view === 'np' && !audio.paused && document.visibilityState === 'visible' && themePop.hidden;

  function nextAutoTheme() {
    const cur = curTheme();
    const pool = THEMES.filter(t => t.mode === cur.mode);
    return pool[(pool.indexOf(cur) + 1) % pool.length];
  }

  /* the logo and covers are masks painted with --accent, so they fade together with the colours: nothing to do here */
  function crossfadeImages() {}

  let fadeTimer;
  function fadeTo(id, temp) {
    const from = curTheme();
    if (from.id === id) return;
    const root = document.documentElement;
    root.classList.add('theme-fading'); /* switched on in the same frame as the new colours, so they blend */
    crossfadeImages(from);
    applyTheme(id, temp);
    clearTimeout(fadeTimer);
    fadeTimer = setTimeout(() => root.classList.remove('theme-fading'), FADE_MS + 150);
  }

  function autoTick() {
    if (!autoCanRun()) { syncAutoTheme(); return; }
    fadeTo(nextAutoTheme().id, true);
    preloadTheme(nextAutoTheme()); /* have the one after that ready well before it is needed */
  }

  /* call whenever something that decides "should it run?" changes */
  function syncAutoTheme() {
    const run = autoCanRun();
    if (run && !AUTO.timer) {
      preloadTheme(nextAutoTheme());
      AUTO.timer = setInterval(autoTick, AUTO_MS);
    } else if (!run && AUTO.timer) {
      clearInterval(AUTO.timer); AUTO.timer = null;
    }
    /* switched off, or left Now Playing: go back to the visitor's own theme (paused / hidden just waits) */
    if ((!AUTO.on || S.view !== 'np') && curTheme().id !== savedThemeId()) fadeTo(savedThemeId(), false);
  }

  function setAutoTheme(on) {
    AUTO.on = !!on;
    store.set('autoTheme', AUTO.on);
    syncAutoUI();
    syncAutoTheme();
  }

  /* ------------------------------ list view ------------------------------- */
  function visibleSongs() {
    let list;
    if (String(S.col).startsWith('pl:')) {
      const pl = S.playlists.find(p => p.id === S.col.slice(3));
      list = pl ? pl.songs.map(id => libMap.get(id)).filter(Boolean) : [];
    } else {
      switch (S.col) {
        case 'all': list = lib; break;
        case 'recent': list = S.recent.map(id => libMap.get(id)).filter(Boolean); break;
        case 'liked': list = lib.filter(s => S.liked.has(s.id)); break;
        case 'offline': list = lib.filter(s => S.offline.has(s.id)); break;
        default: list = lib.filter(s => s.cat === S.col);
      }
    }
    const q = S.query.trim().toLowerCase();
    if (!q) return list;
    return list.filter(s => s.title.toLowerCase().includes(q) || s.genre.toLowerCase().includes(q));
  }

  function isPlaylistReorderable() {
    return String(S.col).startsWith('pl:') && !S.query.trim();
  }

  /* The cover always shows exactly two letters: the first letters of the first two words
     ("Montagem Coral" -> MC, "Acido III" -> AI). A one-word title uses its first two letters ("Ascension" -> AS).
     Words that are only numbers ("2026") are skipped so the letters stay letters. */
  function initials(title) {
    const words = String(title || '').split(/[^\p{L}\p{N}]+/u).filter(Boolean);
    const named = words.filter(w => /\p{L}/u.test(w));            /* words that contain a letter */
    const use = named.length ? named : words;
    const letters = w => Array.from(w).filter(ch => /[\p{L}\p{N}]/u.test(ch));
    let out = use.length > 1 ? [letters(use[0])[0], letters(use[1])[0]] : letters(use[0] || '').slice(0, 2);
    out = out.filter(Boolean);
    while (out.length < 2) out.push('');                          /* a one-letter title ("A"): keep what exists */
    return out.join('').toUpperCase() || '♪';
  }

  /* Song selection mode (long-press / right-click / Ctrl-click a song). `ids` are the selected song ids. */
  const sel = { on: false, ids: new Set(), last: null, swallow: false, pressTimer: 0, pressAt: 0, longAt: 0 };

  function rowHtml(s, i) {
    const on = S.liked.has(s.id);
    const playing = s.id === S.cur;
    const canDrag = isPlaylistReorderable();
    const durStr = s.duration ? fmt(s.duration) : '';
    const isOffline = S.offline.has(s.id);
    const picked = sel.ids.has(s.id);
    return `<li class="row${playing ? ' playing' : ''}${canDrag ? ' can-drag' : ''}${picked ? ' selected' : ''}" data-id="${s.id}" tabindex="0" role="button" aria-label="Play ${esc(s.title)}"${sel.on ? ` aria-selected="${picked}"` : ''}>` +
      (canDrag ? `<span class="grip" aria-hidden="true" title="Drag to reorder"><svg class="ico"><use href="#i-grip"/></svg></span>` : '') +
      `<span class="num"><b>${pad2(i + 1)}</b><span class="bars" aria-hidden="true"><i></i><i></i><i></i></span><span class="check" aria-hidden="true"><svg class="ico"><use href="#i-check"/></svg></span></span>` +
      `<span class="thumb" data-ini="${esc(initials(s.title))}" aria-hidden="true"></span>` +
      `<span class="meta"><span class="title">${esc(s.title)}</span><span class="genre">${esc(s.genre)}</span></span>` +
      `<span class="dur">${durStr}</span>` +
      `<span class="offline-tag${isOffline ? '' : ' empty'}"${isOffline ? ' title="Saved for offline"' : ' aria-hidden="true"'}>${isOffline ? '<svg class="ico"><use href="#i-cloud-check"/></svg>' : ''}</span>` +
      `<button class="like${on ? ' on' : ''}" type="button" data-like="${s.id}" aria-label="${on ? 'Unlike' : 'Like'}" aria-pressed="${on}"><svg class="ico"><use href="#i-heart"/></svg></button>` +
      `<button class="rplay" type="button" data-play="${s.id}" aria-label="Play / pause"><svg class="ico fill i-pl"><use href="#i-play"/></svg><svg class="ico fill i-pa"><use href="#i-pause"/></svg></button>` +
      `</li>`;
  }

  let reorder = null;
  let scrollRaf = 0;

  function placePlaceholder(clientY) {
    const ph = reorder.placeholder;
    const rows = [...listEl.children].filter(el => el.classList.contains('row') && !el.classList.contains('row-placeholder') && el !== reorder.row);
    let before = null;
    for (const sib of rows) {
      const r = sib.getBoundingClientRect();
      if (clientY < r.top + r.height / 2) { before = sib; break; }
    }
    if (before) {
      if (ph.nextElementSibling !== before) listEl.insertBefore(ph, before);
    } else if (listEl.lastElementChild !== ph) {
      listEl.appendChild(ph);
    }
  }

  function commitPlaylistOrder() {
    const pl = S.playlists.find(p => 'pl:' + p.id === S.col);
    if (!pl) return;
    pl.songs = [...listEl.querySelectorAll('.row:not(.row-placeholder)')].map(r => r.dataset.id).filter(Boolean);
    savePlaylists();
    $$('.row:not(.row-placeholder) .num', listEl).forEach((el, i) => { (el.firstElementChild || el).textContent = pad2(i + 1); });
    if (S.queue.length) setQueueFromView();
  }

  function endReorder(commit) {
    if (!reorder) return;
    const { row, placeholder, moved } = reorder;
    cancelAnimationFrame(scrollRaf);
    scrollRaf = 0;
    document.removeEventListener('pointermove', onReorderMove);
    document.removeEventListener('pointerup', onReorderEnd);
    document.removeEventListener('pointercancel', onReorderEnd);
    if (placeholder.parentNode) placeholder.parentNode.insertBefore(row, placeholder);
    placeholder.remove();
    row.classList.remove('row-float');
    row.style.cssText = '';
    listEl.classList.remove('is-sorting');
    document.body.classList.remove('is-sorting');
    reorder = null;
    if (commit && moved) {
      commitPlaylistOrder();
      const stopClick = (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        document.removeEventListener('click', stopClick, true);
      };
      document.addEventListener('click', stopClick, true);
    }
  }

  function onReorderMove(e) {
    if (!reorder || e.pointerId !== reorder.pointerId) return;
    e.preventDefault();
    reorder.moved = true;
    reorder.lastY = e.clientY;
    reorder.row.style.top = (e.clientY - reorder.offsetY) + 'px';
    placePlaceholder(e.clientY);
  }

  function onReorderEnd(e) {
    if (!reorder || e.pointerId !== reorder.pointerId) return;
    endReorder(true);
  }

  function scrollWhileReordering() {
    if (!reorder) return;
    const y = reorder.lastY;
    if (y != null) {
      const box = listScroll.getBoundingClientRect();
      const edge = 64;
      if (y < box.top + edge) listScroll.scrollTop -= Math.max(4, Math.ceil((box.top + edge - y) / 3));
      else if (y > box.bottom - edge) listScroll.scrollTop += Math.max(4, Math.ceil((y - (box.bottom - edge)) / 3));
      placePlaceholder(y);
    }
    scrollRaf = requestAnimationFrame(scrollWhileReordering);
  }

  listEl.addEventListener('pointerdown', e => {
    const grip = e.target.closest('.grip');
    if (!grip || !isPlaylistReorderable() || reorder) return;
    if (e.button != null && e.button !== 0) return;
    const row = grip.closest('.row');
    if (!row) return;
    e.preventDefault();
    e.stopPropagation();
    const rect = row.getBoundingClientRect();
    const placeholder = document.createElement('li');
    placeholder.className = 'row row-placeholder';
    placeholder.style.height = rect.height + 'px';
    placeholder.setAttribute('aria-hidden', 'true');
    row.parentNode.insertBefore(placeholder, row);
    row.classList.add('row-float');
    row.style.position = 'fixed';
    row.style.left = rect.left + 'px';
    row.style.top = rect.top + 'px';
    row.style.width = rect.width + 'px';
    row.style.height = rect.height + 'px';
    row.style.margin = '0';
    row.style.zIndex = '80';
    reorder = { pointerId: e.pointerId, row, placeholder, offsetY: e.clientY - rect.top, lastY: e.clientY, moved: false };
    listEl.classList.add('is-sorting');
    document.body.classList.add('is-sorting');
    document.addEventListener('pointermove', onReorderMove, { passive: false });
    document.addEventListener('pointerup', onReorderEnd);
    document.addEventListener('pointercancel', onReorderEnd);
    scrollRaf = requestAnimationFrame(scrollWhileReordering);
  });

  function renderList(resetScroll) {
    const songs = visibleSongs();
    listEl.innerHTML = songs.map(rowHtml).join('');
    (() => {
      let title = COL_TITLES[S.col] || 'Collection';
      if (String(S.col).startsWith('pl:')) {
        const pl = S.playlists.find(p => p.id === S.col.slice(3));
        title = pl ? pl.name : 'Playlist';
      }
      $('#collTitle').textContent = S.query.trim() ? 'Search' : title;
    })();
    if (!songs.length) {
      emptyEl.textContent = S.query.trim() ? EMPTY_MSG.search : (EMPTY_MSG[S.col] || EMPTY_MSG.cat);
      emptyEl.hidden = false;
    } else emptyEl.hidden = true;
    if (resetScroll) listScroll.scrollTop = 0;
    /* "Add songs" and "Delete playlist" appear only on playlists a visitor created (pl:…), never on built-in collections */
    const onPlaylist = String(S.col).startsWith('pl:') && !S.query.trim();
    $('#plAddSongs').hidden = !onPlaylist;
    $('#plDelete').hidden = !onPlaylist;
    syncNav();
    if (sel.on) syncSelect();
  }

  function syncNav() {
    $$('.nav-item').forEach(b => {
      const key = b.dataset.col;
      const on = S.view === 'np' ? key === 'np' : (key === S.col && key !== 'np');
      b.classList.toggle('on', on);
      if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
    });
  }

  /* ------------------------------- views ---------------------------------- */
  function showView(v, push) {
    if (v === 'np') exitSelect(true);
    S.view = v;
    app.dataset.view = v;
    $('#listView').hidden = v !== 'list';
    $('#npView').hidden = v !== 'np';
    syncNav();
    if (v === 'np' && push !== false) { try { history.pushState({ np: 1 }, ''); } catch (e) {} }
    syncAutoTheme();
  }
  window.addEventListener('popstate', () => {
    if (sel.on && S.view === 'list') { exitSelect(true); return; } /* back button = cancel selecting */
    if (S.view === 'np') showView('list', false);
    closeSidebar();
  });

  function go(col) {
    closeSidebar();
    exitSelect();
    if (col === 'np') { showView('np'); return; }
    S.col = col; S.query = ''; $('#search').value = '';
    const wasNp = S.view === 'np';
    if (wasNp) { showView('list', false); try { if (history.state && history.state.np) history.back(); } catch (e) {} }
    renderList(true);
  }
  $('#nav').addEventListener('click', e => { const b = e.target.closest('.nav-item'); if (b) go(b.dataset.col); });
  $('#logo').addEventListener('click', e => { e.preventDefault(); go('all'); });

  /* ------------------------------ sidebar --------------------------------- */
  function openSidebar() { document.body.classList.add('sb-open'); }
  function closeSidebar() { document.body.classList.remove('sb-open'); }
  $('#sbOpen').addEventListener('click', openSidebar);
  $('#sbClose').addEventListener('click', closeSidebar);
  $('#backdrop').addEventListener('click', closeSidebar);
  PHONE.addEventListener && PHONE.addEventListener('change', closeSidebar);

  /* ------------------------------- search --------------------------------- */
  let searchTimer;
  $('#search').addEventListener('input', e => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      S.query = e.target.value;
      if (S.view === 'np') { showView('list', false); try { if (history.state && history.state.np) history.back(); } catch (err) {} }
      renderList(true);
    }, 90);
  });
  $('#search').addEventListener('keydown', e => { if (e.key === 'Enter') e.target.blur(); });

  /* ------------------------------ playback -------------------------------- */
  /* Volume levelling: every song carries a measured offset (dB, never positive) that is applied on top of the volume
     slider, so loud songs are brought down to the level of the quiet ones. It uses audio.volume only (no Web Audio),
     so the lock screen and Bluetooth playback are untouched. */
  const curGain = () => { const s = libMap.get(S.cur); return s && isFinite(s.gain) ? Math.pow(10, Math.min(0, s.gain) / 20) : 1; };
  const effVol = () => Math.max(0, Math.min(1, S.vol * curGain()));
  audio.volume = S.vol;
  audio.loop = (S.repeatMode === 'one');

  function setQueueFromView() {
    const list = visibleSongs().map(s => s.id);
    S.originalQueue = list.slice();
    if (S.shuffle) {
      const rest = list.filter(id => id !== S.cur);
      for (let i = rest.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [rest[i], rest[j]] = [rest[j], rest[i]];
      }
      S.queue = S.cur ? [S.cur, ...rest] : rest;
    } else {
      S.queue = list;
    }
  }

  function fadeTransition(fn) {
    if (!S.crossfade || audio.paused || audio.ended || document.hidden) { fn(); return; } /* no timer-based fades in the background */
    const startVol = audio.volume;
    const steps = 6;
    const interval = 25;
    let s = 0;
    const down = setInterval(() => {
      s++;
      audio.volume = Math.max(0, startVol * (1 - s / steps));
      if (s >= steps) {
        clearInterval(down);
        fn();
        let u = 0;
        const up = setInterval(() => {
          u++;
          audio.volume = Math.min(effVol(), effVol() * (u / steps));
          if (u >= steps) {
            clearInterval(up);
            audio.volume = effVol();
          }
        }, interval);
      }
    }, interval);
  }

  /* Songs saved for offline are read from the cache and played from a blob URL, so the service worker never
     has to stream audio (a service worker that proxies audio gets suspended when the phone locks, which cuts playback). */
  let offlineBlobUrl = '';
  function setAudioSource(s) {
    if (offlineBlobUrl) { URL.revokeObjectURL(offlineBlobUrl); offlineBlobUrl = ''; }
    if (S.offline.has(s.id) && !s.user && 'caches' in window) {
      caches.open('stereo-audio-v1').then(c => c.match(s.src, { ignoreSearch: true })).then(res => res ? res.blob() : null).then(blob => {
        if (S.cur !== s.id) return;
        if (blob) { offlineBlobUrl = URL.createObjectURL(blob); audio.src = offlineBlobUrl; }
        else audio.src = s.src;
        audio.load();
        if (S.wantPlay) playAudio();
      }).catch(() => { if (S.cur === s.id) { audio.src = s.src; audio.load(); if (S.wantPlay) playAudio(); } });
      return;
    }
    if (nextPre.id === s.id && nextPre.url) { /* downloaded while the last song played: starts at once, no network needed (locked phone) */
      offlineBlobUrl = nextPre.url; nextPre = { id: '', url: '' };
      audio.src = offlineBlobUrl; audio.load();
      return;
    }
    audio.src = s.src;
    audio.load();
  }

  /* While a song plays, the next one is downloaded in the background. A locked phone throttles the network the moment
     one song ends, so a song that still has to be fetched then often never starts; one already in memory starts at once. */
  let nextPre = { id: '', url: '' }, preBusy = '';
  function nextIdForPrefetch() {
    if (S.repeatMode === 'one') return null;
    const q = S.queue.length ? S.queue : lib.map(x => x.id);
    const i = q.indexOf(S.cur);
    if (i < 0 || !q.length) return null;
    if (S.repeatMode === 'off' && i >= q.length - 1) return null;
    return q[(i + 1) % q.length];
  }
  /* The next song is fetched only once the current one is fully buffered or nearly over, so the two downloads never
     compete for a slow connection (that starved the playing song and made it stop). */
  function maybePrefetch() {
    try {
      const c = navigator.connection; if (c && c.saveData) return;
      const d = audio.duration; if (!isFinite(d) || d <= 0 || audio.paused) return;
      const b = audio.buffered, end = b && b.length ? b.end(b.length - 1) : 0;
      if (end >= d - 1 || d - audio.currentTime < 40) prefetchNext();
    } catch (e) {}
  }
  function prefetchNext() {
    try {
      const id = nextIdForPrefetch(); if (!id || id === S.cur || nextPre.id === id || preBusy === id) return;
      const s = libMap.get(id);
      if (!s || s.user || S.offline.has(id) || !s.src || /^(blob|data):/.test(s.src) || !window.fetch) return;
      preBusy = id;
      fetch(s.src, { mode: 'cors', cache: 'force-cache' }).then(r => r.ok ? r.blob() : Promise.reject()).then(b => {
        if (preBusy !== id) return;
        if (nextPre.url) URL.revokeObjectURL(nextPre.url);
        nextPre = { id, url: URL.createObjectURL(b.type ? b : new Blob([b], { type: 'audio/mpeg' })) };
      }).catch(() => {}).then(() => { if (preBusy === id) preBusy = ''; });
    } catch (e) {}
  }

  function loadSong(id, autoplay) {
    const s = libMap.get(id);
    if (!s) return;
    const changed = S.cur !== id || !audio.src;
    S.cur = id;
    S.wantPlay = !!autoplay;
    store.set('last', id);
    if (changed) {
      /* Prefer a fuller buffer so playback survives the screen turning off. */
      try { audio.preload = 'auto'; } catch (e) {}
      setAudioSource(s);
      if (S.vol > 0 && !(S.crossfade && !audio.paused && !document.hidden)) audio.volume = effVol();
      if (s.user && s.gain === undefined) levelUserSong(s);
      resumeArmed = !!autoplay;
    }
    syncNow();
    updateMediaSession();
    if (autoplay) playAudio();
  }

  function playAudio() {
    S.wantPlay = true;
    initVisualizer();
    updateMediaSession();
    const p = audio.play();
    if (p && p.catch) p.catch(err => {
      if (err && err.name === 'NotAllowedError') { setTimeout(resumeWhenReady, 400); return; }
      if (err && err.name === 'AbortError') return;
      failed();
    });
  }
  function failed() {
    const s = libMap.get(S.cur);
    toast(`Couldn’t load “${s ? s.title : 'this song'}”. Check that its file is in the tracks folder.`, 4500);
  }

  function togglePlay() {
    if (!S.cur) return;
    if (audio.paused) {
      if (audio.error) { audio.load(); }
      playAudio();
    } else {
      S.wantPlay = false;
      audio.pause();
    }
  }

  function step(dir, manual = true) {
    let q = S.queue.length ? S.queue : lib.map(s => s.id);
    let i = q.indexOf(S.cur);
    if (i < 0) { q = lib.map(s => s.id); i = q.indexOf(S.cur); }
    if (!q.length) return;
    if (!manual && dir > 0 && S.repeatMode === 'off' && i >= q.length - 1) {
      S.wantPlay = false;
      audio.pause();
      audio.currentTime = 0;
      updateProgress();
      return;
    }
    const nextId = q[(i + dir + q.length) % q.length];
    fadeTransition(() => loadSong(nextId, true));
  }
  function prev() { if (audio.currentTime > 3) audio.currentTime = 0; else step(-1, true); }
  function next(manual = true) { step(1, manual); }

  /* phones / tablets: swipe left on Now Playing = next song, swipe right = previous song */
  function swipeSong(dir) {
    step(dir);
    const body = $('#npView .np-body');
    if (!body) return;
    body.classList.remove('swipe-next', 'swipe-prev');
    void body.offsetWidth; /* restart the animation if swiped twice quickly */
    body.classList.add(dir > 0 ? 'swipe-next' : 'swipe-prev');
    body.addEventListener('animationend', () => body.classList.remove('swipe-next', 'swipe-prev'), { once: true });
  }
  (function () {
    const npEl = $('#npView');
    const scroller = npEl.querySelector('.np-scroll');
    let sx = 0, sy = 0, st = 0, track = false, mode = '', closing = false;
    const reset = () => { npEl.style.transition = ''; npEl.style.transform = ''; npEl.style.opacity = ''; };
    npEl.addEventListener('touchstart', e => {
      track = false; mode = '';
      if (closing || !PHONE.matches || e.touches.length !== 1) return;
      if (e.target.closest('input, button')) return; /* sliders and buttons keep their own touch behaviour */
      sx = e.touches[0].clientX; sy = e.touches[0].clientY; st = Date.now(); track = true;
    }, { passive: true });
    npEl.addEventListener('touchmove', e => {
      if (!track) return;
      const t = e.touches[0], dx = t.clientX - sx, dy = t.clientY - sy;
      if (!mode) {
        if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
        mode = (dy > 0 && dy > Math.abs(dx) * 1.2 && (!scroller || scroller.scrollTop <= 0)) ? 'down' : 'other';
      }
      if (mode !== 'down') return;
      if (e.cancelable) e.preventDefault();
      const y = Math.max(0, dy);
      npEl.style.transition = 'none';
      npEl.style.transform = `translateY(${y}px)`;
      npEl.style.opacity = String(Math.max(.35, 1 - y / 520));
    }, { passive: false });
    npEl.addEventListener('touchend', e => {
      if (!track) return;
      track = false;
      const t = e.changedTouches[0], dx = t.clientX - sx, dy = t.clientY - sy, dt = Date.now() - st;
      if (mode === 'down') {
        mode = '';
        if (dy > 110 || (dy > 50 && dy / Math.max(dt, 1) > 0.5)) {
          closing = true;
          npEl.style.transition = 'transform .26s cubic-bezier(.4,0,.2,1), opacity .26s';
          npEl.style.transform = 'translateY(100%)';
          npEl.style.opacity = '0';
          setTimeout(() => { $('#npBack').click(); setTimeout(() => { reset(); closing = false; }, 60); }, 250);
        } else {
          npEl.style.transition = 'transform .25s cubic-bezier(.2,.8,.2,1), opacity .25s';
          npEl.style.transform = ''; npEl.style.opacity = '';
          setTimeout(reset, 270);
        }
        return;
      }
      /* a quick, mostly-horizontal flick of at least 60px */
      if (dt > 800 || Math.abs(dx) < 60 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
      swipeSong(dx < 0 ? 1 : -1);
    }, { passive: true });
    npEl.addEventListener('touchcancel', () => { track = false; if (mode === 'down') { mode = ''; reset(); } }, { passive: true });
  })();
  function skip(sec) {
    const d = audio.duration;
    let t = audio.currentTime + sec;
    t = Math.max(0, isFinite(d) ? Math.min(d - 0.1, t) : t);
    audio.currentTime = t;
  }

  function playFromRow(id) {
    if (id === S.cur) { togglePlay(); return; }
    setQueueFromView();
    loadSong(id, true);
  }

  listEl.addEventListener('click', e => {
    if (sel.swallow) { sel.swallow = false; e.preventDefault(); return; } /* the click that ends a long-press */
    if (e.target.closest('.grip')) { e.preventDefault(); e.stopPropagation(); return; }
    const pick = e.target.closest('.row');
    if (pick && sel.on) { toggleSelect(pick.dataset.id, e.shiftKey); return; }          /* selecting: tap = tick / untick */
    if (pick && (e.ctrlKey || e.metaKey) && !e.target.closest('button')) { enterSelect(pick.dataset.id); return; } /* desktop: Ctrl/Cmd-click starts it */
    const like = e.target.closest('[data-like]');
    if (like) { e.stopPropagation(); toggleLike(like.dataset.like); return; }
    const row = e.target.closest('.row');
    if (row) playFromRow(row.dataset.id);
  });
  listEl.addEventListener('keydown', e => {
    if ((e.key === 'Enter' || e.key === ' ') && e.target.classList.contains('row')) {
      e.preventDefault();
      if (sel.on) toggleSelect(e.target.dataset.id); else playFromRow(e.target.dataset.id);
    }
  });

  /* Now Playing cover: spins as a circle while playing; on pause it eases back upright and morphs to the square */
  const npArt = $('#npArt');
  const SPIN_SECONDS = 14; /* keep in sync with np-vinyl-spin in style.css */
  let settleTimer = 0;
  function coverAngle() {
    const m = getComputedStyle(npArt).transform;
    if (!m || m === 'none') return 0;
    const v = m.slice(m.indexOf('(') + 1, -1).split(',').map(parseFloat);
    let deg = Math.atan2(v[1], v[0]) * 180 / Math.PI;
    if (deg < 0) deg += 360;
    return deg;
  }
  function coverSpinStart() {
    clearTimeout(settleTimer);
    const deg = coverAngle(); /* read before the animation takes over, so a quick resume continues from here */
    npArt.classList.remove('is-settling');
    npArt.style.transform = '';
    npArt.style.animationDelay = '-' + (deg / 360 * SPIN_SECONDS).toFixed(3) + 's';
  }
  function coverSettle() {
    const deg = coverAngle(); /* read while still spinning */
    npArt.style.animationDelay = '';
    app.classList.remove('is-playing'); /* stops the spin so the frozen angle below takes over */
    if (deg < 0.5 || deg > 359.5) return;
    npArt.classList.remove('is-settling');
    npArt.style.transform = 'rotate(' + deg + 'deg)'; /* freeze at the current angle... */
    void npArt.offsetWidth;
    npArt.classList.add('is-settling');
    npArt.style.transform = 'rotate(' + (deg > 180 ? 360 : 0) + 'deg)'; /* ...then turn the short way to upright */
    clearTimeout(settleTimer);
    settleTimer = setTimeout(() => { npArt.classList.remove('is-settling'); npArt.style.transform = ''; }, 900);
  }

  /* Web Audio API visualizer */
  let audioCtx = null, analyser = null, audioSrcNode = null, freqData = null, tempoAn = null, tempoData = null;
  /* ------------------------------ equalizer ------------------------------- */
  /* The Web Audio graph is only built once the equalizer is actually used (a non-flat setting), so
     with the default flat setting the audio plays natively exactly as before. */
  const EQ_BANDS = [
    { f: 60,    type: 'lowshelf',  name: 'Bass' },
    { f: 230,   type: 'peaking',   name: 'Low mid' },
    { f: 910,   type: 'peaking',   name: 'Mid' },
    { f: 3600,  type: 'peaking',   name: 'High mid' },
    { f: 12000, type: 'highshelf', name: 'Treble' }
  ];
  const EQ_PRESETS = [
    { n: 'Flat', g: [0, 0, 0, 0, 0] },
    { n: 'Bass boost', g: [8, 5, 0, 0, 0] },
    { n: 'Treble boost', g: [0, 0, 0, 4, 8] },
    { n: 'Vocal', g: [-3, -1, 4, 4, 1] },
    { n: 'Rock', g: [5, 3, -2, 3, 5] },
    { n: 'Loudness', g: [6, 2, -1, 2, 6] }
  ];
  const eqGet = () => { const v = store.get('eq', null); return Array.isArray(v) && v.length === 5 ? v.map(n => +n || 0) : [0, 0, 0, 0, 0]; };
  S.eq = eqGet();
  let eqCtx = null, eqFilters = null;
  const eqFlat = () => S.eq.every(v => v === 0);
  const eqSameOrigin = () => { try { const u = audio.currentSrc || audio.src; return !u || u.startsWith('blob:') || !!audio.crossOrigin || new URL(u, location.href).origin === location.origin; } catch (e) { return true; } };
  function eqBuild() {
    if (eqCtx) return true;
    if (!eqSameOrigin()) return false; /* a cross-origin file would go silent inside a Web Audio graph */
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return false;
      eqCtx = new AC();
      const src = eqCtx.createMediaElementSource(audio);
      eqFilters = EQ_BANDS.map(b => { const f = eqCtx.createBiquadFilter(); f.type = b.type; f.frequency.value = b.f; if (b.type === 'peaking') f.Q.value = 1; f.gain.value = 0; return f; });
      analyser = eqCtx.createAnalyser();
      analyser.fftSize = 512;               /* fine enough to isolate the bass, still answers within ~12 ms */
      analyser.smoothingTimeConstant = 0.3; /* light smoothing = snappier than the default 0.8 */
      freqData = new Uint8Array(analyser.frequencyBinCount);
      tempoAn = eqCtx.createAnalyser(); tempoAn.fftSize = 1024; tempoAn.smoothingTimeConstant = 0; /* raw, so note onsets stay sharp */
      tempoData = new Uint8Array(tempoAn.frequencyBinCount);
      src.connect(tempoAn);
      src.connect(analyser);                /* a tap: it listens, the sound still goes src -> equalizer -> speakers */
      let node = src; eqFilters.forEach(f => { node.connect(f); node = f; });
      node.connect(eqCtx.destination);
      eqCtx.onstatechange = () => { if (eqCtx.state !== 'running' && S.wantPlay) eqCtx.resume().catch(() => {}); };
      return true;
    } catch (e) { eqCtx = null; eqFilters = null; return false; }
  }
  function eqApply() {
    /* The steady pulse never listens to the audio, so Web Audio is built only when the equalizer is really used.
       Routing the song through an AudioContext is what makes phones cut playback when the screen locks. */
    if (!eqCtx && (eqFlat() || !eqBuild())) { syncEqBtn(); return; }
    eqFilters.forEach((f, i) => { f.gain.value = S.eq[i]; });
    if (eqCtx.state !== 'running') eqCtx.resume().catch(() => {});
    syncEqBtn();
    reactSync();
  }
  function initVisualizer() { eqApply(); }

  /* ------------------------ steady pulse cover + rings --------------------- */
  /* THE COVER expands for 0.5 s, then contracts for 0.5 s (full cycle = COVER_PULSE_MS = 1000 ms).
     Rings launch every RING_MS (500 ms). Both ignore the song's bass / spectrum.
       - the cover stays a circle and scales smoothly bigger → smaller → bigger;
       - largest cover size comes from CSS (--pulse-max on .np-art). */
  S.react = !!store.get('react', false);
  document.body.classList.toggle('no-react', !S.react);
  const REDUCED = window.matchMedia('(prefers-reduced-motion: reduce)');
  const artWrap = $('.np-art'), artImg = $('#npArt'), plThumbEl = $('#plThumb');
  const RING_MS = 500;
  const COVER_PULSE_MS = 1000; /* 0.5 s expand + 0.5 s contract */
  let rLoop = 0, rEnv = 0, rLastT = 0, ringTimer = 0, pulseOrigin = 0;

  /* how far the cover swells and how far the rings travel, as multiples of its resting size (from CSS per layout) */
  let PULSE_MAX = 325 / 300, RING_END = 400 / 300;
  function readSizes() {
    if (!artWrap) return;
    const cs = getComputedStyle(artWrap);
    PULSE_MAX = parseFloat(cs.getPropertyValue('--pulse-max')) || PULSE_MAX;
    RING_END = parseFloat(cs.getPropertyValue('--ring-end')) || RING_END;
  }
  window.addEventListener('resize', readSizes);

  /* ---- rings: thin, steady, always the same size ---- */
  function spawnRing() {
    if (S.view !== 'np' || document.hidden || !artWrap || !artWrap.animate || artWrap.querySelectorAll('.beat-ring').length > 10) return;
    const el = document.createElement('i'); el.className = 'beat-ring'; artWrap.appendChild(el);
    const a = el.animate([{ transform: 'scale(.92)', opacity: .7 }, { transform: 'scale(' + RING_END + ')', opacity: 0 }], { duration: 2400, easing: 'linear', fill: 'both' });
    a.onfinish = () => el.remove();
  }
  function ringsStart() {
    if (ringTimer || REDUCED.matches || !S.react || audio.paused) return;
    readSizes();
    pulseOrigin = performance.now(); /* keep cover pulse locked to the first ring */
    spawnRing();
    ringTimer = setInterval(() => { if (!audio.paused) spawnRing(); }, RING_MS);
  }
  function ringsStop() { clearInterval(ringTimer); ringTimer = 0; }

  /* ---- the cover (0.5 s expand, 0.5 s contract — circle stays circular) ---- */
  const reactOn = () => S.react && !REDUCED.matches;
  function reactSync() {
    app.classList.toggle('has-analyser', reactOn());
    readSizes();
    ringsStart();
    if (reactOn() && !audio.paused && !rLoop) { rLastT = 0; rLoop = requestAnimationFrame(reactFrame); }
  }
  function reactRelease() {
    cancelAnimationFrame(rLoop); rLoop = 0; rEnv = 0;
    ringsStop();
    if (artImg) artImg.style.scale = '';
    if (plThumbEl) plThumbEl.style.scale = '';
    if (!reactOn()) app.classList.remove('has-analyser');
  }
  function reactFrame(now) {
    rLoop = 0;
    if (!reactOn() || audio.paused) { reactRelease(); return; }
    rLoop = requestAnimationFrame(reactFrame);

    /* triangle wave: 0→1 over first 0.5 s (expand), 1→0 over next 0.5 s (contract) */
    const phase = ((now - pulseOrigin) % COVER_PULSE_MS + COVER_PULSE_MS) % COVER_PULSE_MS / COVER_PULSE_MS;
    const e = phase < 0.5 ? phase * 2 : (1 - phase) * 2;

    rEnv = e; /* direct — smooth linear expand/contract, no thump envelope */
    if (S.view === 'np') artImg.style.scale = String(1 + rEnv * (PULSE_MAX - 1));
    else if (plThumbEl) plThumbEl.style.scale = String(1 + rEnv * 0.25);   /* the mini-player cover pulses too */
  }
  audio.addEventListener('loadstart', () => { rEnv = 0; });
  REDUCED.addEventListener && REDUCED.addEventListener('change', () => { reactRelease(); reactSync(); });

  const reactBtn = $('#reactBtn'), npPulse = $('#npPulse');
  function syncReactBtn() {
    if (reactBtn) {
      reactBtn.setAttribute('aria-checked', String(S.react));
      $('span', reactBtn).textContent = 'Steady pulse cover: ' + (S.react ? 'On' : 'Off');
    }
    if (npPulse) {
      npPulse.setAttribute('aria-pressed', String(S.react));
      const t = 'Pulse cover: ' + (S.react ? 'On' : 'Off');
      npPulse.title = t; npPulse.setAttribute('aria-label', t);
    }
  }
  syncReactBtn();
  function togglePulse() {
    S.react = !S.react; store.set('react', S.react);
    document.body.classList.toggle('no-react', !S.react);
    syncReactBtn();
    if (S.react) { if (!audio.paused) eqApply(); reactSync(); } else reactRelease();
    toast(S.react ? 'Steady pulse cover on' : 'Steady pulse cover off', 1800);
  }
  if (reactBtn) reactBtn.addEventListener('click', togglePulse);
  if (npPulse) npPulse.addEventListener('click', togglePulse);
  function syncEqBtn() { $$('.ext-eq').forEach(b => b.classList.toggle('active', !eqFlat())); }
  const fmtDb = v => (v > 0 ? '+' : '') + v + ' dB';
  function renderEq() {
    $('#eqPresets').innerHTML = EQ_PRESETS.map((p, i) => `<button type="button" class="chip${p.g.join() === S.eq.join() ? ' on' : ''}" data-p="${i}"><span>${p.n}</span></button>`).join('');
    $('#eqBands').innerHTML = EQ_BANDS.map((b, i) => `<div class="eq-band"><label for="eqb${i}">${b.name}</label><input class="range" id="eqb${i}" data-b="${i}" type="range" min="-12" max="12" step="1" value="${S.eq[i]}" aria-label="${b.name}"><output id="eqo${i}">${fmtDb(S.eq[i])}</output></div>`).join('');
    $$('#eqBands input').forEach(el => setRange(el, (+el.value + 12) / 24));
    $('#eqReset').hidden = eqFlat();
    $('#eqNote').textContent = eqFlat() ? 'Flat — the original sound' : 'Equalizer is on';
  }
  function eqSet(vals, save = true) {
    S.eq = vals.slice();
    if (save) store.set('eq', S.eq);
    if (!eqCtx && !eqFlat() && !eqBuild()) { toast('The equalizer isn’t available for this song’s source', 3000); S.eq = [0, 0, 0, 0, 0]; store.set('eq', S.eq); }
    eqApply();
  }
  $('#eqPresets').addEventListener('click', e => { const b = e.target.closest('[data-p]'); if (!b) return; eqSet(EQ_PRESETS[+b.dataset.p].g); renderEq(); });
  $('#eqBands').addEventListener('input', e => {
    const el = e.target.closest('[data-b]'); if (!el) return;
    const v = S.eq.slice(); v[+el.dataset.b] = +el.value;
    $('#eqo' + el.dataset.b).textContent = fmtDb(+el.value);
    setRange(el, (+el.value + 12) / 24);
    eqSet(v);
    $('#eqReset').hidden = eqFlat();
    $('#eqNote').textContent = eqFlat() ? 'Flat — the original sound' : 'Equalizer is on';
    $$('#eqPresets .chip').forEach((c, i) => c.classList.toggle('on', EQ_PRESETS[i].g.join() === S.eq.join()));
  });
  $('#eqReset').addEventListener('click', () => { eqSet([0, 0, 0, 0, 0]); renderEq(); });
  function openEq() { renderEq(); openModal($('#eqModal')); }
  syncEqBtn();

  /* audio events */
  audio.addEventListener('play', () => {
    coverSpinStart();
    initVisualizer();
    app.classList.add('is-playing');
    reactSync();
    if (S.cur) {
      if (S.recent[0] !== S.cur) {
        S.recent = [S.cur].concat(S.recent.filter(x => x !== S.cur)).slice(0, 40);
        store.set('recent', S.recent);
        if (S.col === 'recent' && S.view === 'list' && !S.query) { /* keep list stable while browsing it */ }
      }
    }
    startRaf(); updateMediaSession();
    if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'playing';
    syncAutoTheme();
  });
  audio.addEventListener('pause', () => {
    coverSettle(); reactRelease();
    app.classList.remove('is-playing'); stopRaf(); updateProgress();
    /* a song that just finished fires 'pause' right before 'ended': telling the phone "paused" here makes it drop the
       lock-screen player, and then it refuses to start the next song. Only report paused for a real pause. */
    if ('mediaSession' in navigator && !(audio.ended && S.wantPlay)) navigator.mediaSession.playbackState = 'paused';
    syncAutoTheme();
  });
  audio.addEventListener('ended', () => {
    /* everything here must run synchronously inside the event: a phone only lets a locked page start the next song
       from the 'ended' event itself (no timers, no waiting), so nothing below may throw or defer */
    try {
      if (S.repeatMode === 'one') {
        audio.currentTime = 0;
        playAudio();
      } else {
        next(false);
      }
    } catch (e) {
      try { const q = S.queue.length ? S.queue : lib.map(x => x.id); const i = q.indexOf(S.cur); audio.src = libMap.get(q[(i + 1) % q.length]).src; S.cur = q[(i + 1) % q.length]; audio.play(); } catch (e2) {}
    }
  });
  /* if the phone refused play() for a moment (or the file was still loading), start as soon as there is data */
  let resumeArmed = false; /* only while the player itself is starting a song (not after a Bluetooth/route pause) */
  const resumeWhenReady = () => { if (resumeArmed && S.wantPlay && audio.paused && !audio.ended && S.cur) playAudio(); };
  audio.addEventListener('playing', () => { resumeArmed = false; });
  audio.addEventListener('canplay', resumeWhenReady);
  audio.addEventListener('loadeddata', resumeWhenReady);
  /* a streamed song that stalls (weak network, Bluetooth hand-over) is reconnected at the same spot instead of freezing */
  let stallTimer = 0, stallTries = 0, stallSong = '';
  const clearStall = () => { clearTimeout(stallTimer); stallTimer = 0; };
  const onStall = () => {
    if (stallTimer || !S.wantPlay || audio.paused || audio.ended || !S.cur) return;
    stallTimer = setTimeout(() => {
      stallTimer = 0;
      if (!S.wantPlay || audio.ended || audio.readyState >= 3 || !audio.src) return;
      if (stallSong !== S.cur) { stallSong = S.cur; stallTries = 0; }
      if (++stallTries > 3) return;
      const t = audio.currentTime, src = audio.currentSrc || audio.src;
      resumeArmed = true;
      audio.addEventListener('loadedmetadata', function once() { audio.removeEventListener('loadedmetadata', once); try { audio.currentTime = t; } catch (e) {} }, { once: true });
      audio.src = src; audio.load(); playAudio();
    }, 7000);
  };
  audio.addEventListener('waiting', onStall);
  audio.addEventListener('stalled', onStall);
  ['playing', 'canplaythrough', 'pause', 'emptied'].forEach(ev => audio.addEventListener(ev, clearStall));
  audio.addEventListener('timeupdate', updateProgress);
  audio.addEventListener('durationchange', () => { lastPosAt = 0; updateProgress(); updatePosition(); });
  audio.addEventListener('loadedmetadata', updateProgress);
  audio.addEventListener('error', () => {
    if (!audio.src) return;
    const s = libMap.get(S.cur);
    if (audio.crossOrigin && !eqCtx && s && !s.triedNoCors) {
      s.triedNoCors = true; audio.removeAttribute('crossorigin'); /* host sends no CORS headers: play it plainly */
      audio.src = s.src; audio.load();
      if (S.wantPlay) playAudio();
      return;
    }
    if (s && s.alt && !s.triedAlt) {
      /* main file missing: try the fallback link once */
      s.triedAlt = true; s.src = s.alt;
      audio.src = s.alt; audio.load();
      if (S.wantPlay) playAudio();
      return;
    }
    failed();
  });

  /* progress bars */
  let raf = 0;
  const startRaf = () => { if (!raf) raf = requestAnimationFrame(tick); };
  const stopRaf = () => { cancelAnimationFrame(raf); raf = 0; };
  function tick() {
    updateProgress();
    raf = audio.paused ? 0 : requestAnimationFrame(tick);
  }

  const seeks = $$('[data-seek]');
  const vols = $$('[data-vol]');
  const dragging = new WeakSet();

  function setRange(el, frac) {
    el.style.setProperty('--p', String(frac));
    const wrap = el.closest('.np-seek'); /* the wavy Now Playing bar reads --p from its wrapper */
    if (wrap) wrap.style.setProperty('--p', String(frac));
  }

  /* Runs on every animation frame while playing, so it must stay cheap. It used to rewrite the time labels and push the
     position to the phone's media session ~60 times a second; with a Bluetooth speaker or headphones connected that
     floods the Bluetooth link (the speaker is sent every update) and the page starts lagging and the audio drops. */
  const timeEls = ['#plTime', '#npTime'].map(q => $(q)), durEl = $('#npDur');
  let lastTx = '', lastDx = '', lastFrac = -1, lastPosAt = 0;
  function updateProgress() {
    const d = audio.duration, t = audio.currentTime;
    const ok = isFinite(d) && d > 0;
    const frac = ok ? Math.min(1, t / d) : 0;
    if (Math.abs(frac - lastFrac) > 0.0004 || frac === 0 || frac === 1) {
      lastFrac = frac;
      seeks.forEach(el => {
        el.disabled = !ok;
        if (!dragging.has(el)) el.value = String(Math.round(frac * 1000));
        setRange(el, dragging.has(el) ? el.value / 1000 : frac);
      });
    }
    const tx = fmt(t);
    if (tx !== lastTx) {
      lastTx = tx;
      timeEls.forEach(el => { if (el) { el.textContent = tx; el.title = ok ? `${tx} / ${fmt(d)}` : tx; } });
    }
    const dx = fmt(ok ? d : 0);
    if (dx !== lastDx) { lastDx = dx; if (durEl) durEl.textContent = dx; } /* total length, shown at the end of the bar */
    if (ok && Date.now() - lastPosAt > 5000) { lastPosAt = Date.now(); updatePosition(); maybePrefetch(); }
  }

  seeks.forEach(el => {
    el.addEventListener('pointerdown', () => dragging.add(el));
    const end = () => dragging.delete(el);
    el.addEventListener('pointerup', end); el.addEventListener('pointercancel', end); el.addEventListener('blur', end);
    el.addEventListener('input', () => {
      const d = audio.duration;
      if (isFinite(d) && d > 0) { audio.currentTime = (el.value / 1000) * d; }
      seeks.forEach(o => { if (o !== el) { o.value = el.value; } setRange(o, el.value / 1000); });
      $('#plTime').textContent = $('#npTime').textContent = fmt(audio.currentTime);
    });
  });

  /* volume */
  function applyVolume() {
    audio.volume = effVol(); audio.muted = S.muted;
    vols.forEach(el => { el.value = String(Math.round(S.vol * 100)); setRange(el, S.vol); });
    app.classList.toggle('muted', S.muted || S.vol === 0);
  }
  vols.forEach(el => el.addEventListener('input', () => {
    S.vol = el.value / 100; S.muted = false; store.set('vol', S.vol); applyVolume();
  }));
  applyVolume();

  /* repeat modes (off -> all -> one) */
  function cycleRepeat() {
    const modes = ['off', 'all', 'one'];
    const nextIdx = (modes.indexOf(S.repeatMode) + 1) % modes.length;
    applyRepeatMode(modes[nextIdx]);
    const labels = { off: 'Repeat off', all: 'Repeat all songs', one: 'Repeat current song' };
    toast(labels[S.repeatMode], 1800);
  }

  function applyRepeatMode(mode) {
    S.repeatMode = mode;
    store.set('repeatMode', mode);
    audio.loop = (mode === 'one');
    $$('[data-act="repeat"]').forEach(b => {
      b.dataset.repeatMode = mode;
      b.setAttribute('aria-label', 'Repeat mode: ' + mode);
      b.title = 'Repeat: ' + (mode === 'one' ? 'current song' : mode === 'all' ? 'all songs' : 'off');
    });
  }
  applyRepeatMode(S.repeatMode);

  /* shuffle */
  function toggleShuffle() {
    S.shuffle = !S.shuffle;
    store.set('shuffle', S.shuffle);
    if (S.shuffle) {
      if (!S.originalQueue.length) S.originalQueue = S.queue.slice();
      const rest = S.queue.filter(id => id !== S.cur);
      for (let i = rest.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [rest[i], rest[j]] = [rest[j], rest[i]];
      }
      S.queue = S.cur ? [S.cur, ...rest] : rest;
    } else {
      if (S.originalQueue.length) S.queue = S.originalQueue.slice();
      else setQueueFromView();
    }
    syncShuffle();
    if (!$('#queueModal').hidden) renderQueue();
    toast(S.shuffle ? 'Shuffle on' : 'Shuffle off', 1600);
  }

  function syncShuffle() {
    $$('[data-act="shuffle"]').forEach(b => {
      b.setAttribute('aria-pressed', String(S.shuffle));
      b.classList.toggle('active', S.shuffle);
      b.title = S.shuffle ? 'Shuffle: on' : 'Shuffle: off';
    });
  }
  syncShuffle();

  /* generic transport buttons */
  document.addEventListener('click', e => {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    switch (b.dataset.act) {
      case 'toggle': togglePlay(); break;
      case 'prev': prev(); break;
      case 'next': next(true); break;
      case 'rew': skip(-10); break;
      case 'ff': skip(10); break;
      case 'mute': S.muted = !S.muted; applyVolume(); break;
      case 'repeat': cycleRepeat(); break;
      case 'shuffle': toggleShuffle(); break;
      case 'queue': openQueue(); break;
      case 'timer': openSleep(); break;
      case 'speed': openSpeed(); break;
      case 'eq': openEq(); break;
      case 'expand': showView('np'); break;
    }
  });
  $('.pl-left').addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); showView('np'); } });

  $('#npBack').addEventListener('click', () => {
    if (history.state && history.state.np) history.back(); else showView('list', false);
  });

  /* ------------------------------- liking --------------------------------- */
  function toggleLike(id, quiet) {
    if (S.liked.has(id)) S.liked.delete(id); else S.liked.add(id);
    store.set('liked', Array.from(S.liked));
    const on = S.liked.has(id);
    $$(`[data-like="${id}"]`).forEach(b => { b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); b.setAttribute('aria-label', on ? 'Unlike' : 'Like'); });
    if (id === S.cur) syncLike();
    if (S.col === 'liked' && !S.query && S.view === 'list' && !on) {
      const row = listEl.querySelector(`.row[data-id="${id}"]`);
      if (row) row.remove();
      if (!listEl.children.length) { emptyEl.textContent = EMPTY_MSG.liked; emptyEl.hidden = false; }
      else $$('.row .num', listEl).forEach((n, i) => { (n.firstElementChild || n).textContent = pad2(i + 1); });
    }
    if (!quiet) toast(on ? 'Added to Liked Songs' : 'Removed from Liked Songs', 1600);
  }
  function syncLike() {
    const b = $('#npLike'); const on = S.liked.has(S.cur);
    b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on));
    b.setAttribute('aria-label', on ? 'Unlike' : 'Like');
  }
  $('#npLike').addEventListener('click', () => { if (S.cur) toggleLike(S.cur); });

  /* ------------------------------ download -------------------------------- */
  $('#npDownload').addEventListener('click', async () => {
    const s = libMap.get(S.cur);
    if (!s) { toast('Nothing is playing'); return; }
    const name = (s.title || 'song').replace(/[^\w\s\-\.]+/g, '').trim() + '.mp3';
    const save = href => {
      const a = document.createElement('a');
      a.href = href; a.download = name;
      document.body.appendChild(a); a.click(); a.remove();
    };
    try {
      if (s.user && window.StereoAndroid) {
        toast('Songs you added are already stored on this phone', 2600);
        return;
      } else if (s.user) {
        save(s.src); /* blob: URL from this device — saves directly */
      } else if (window.StereoAndroid) {
        /* Android app: saves to the phone's Downloads folder */
        window.StereoAndroid.download(s.src, name);
      } else if (window.stereoDesktop) {
        /* desktop app: native "Save as" dialog, no cross-origin limits */
        const r = await window.stereoDesktop.download(s.src, name);
        if (!r || !r.ok) {
          if (r && r.state === 'cancelled') { toast('Download cancelled', 1800); return; }
          throw new Error('desktop download failed');
        }
      } else {
        /* the download attribute is ignored on cross-origin links, so fetch the file and save it as a blob */
        toast('Preparing download…', 2000);
        const res = await fetch(s.src);
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const url = URL.createObjectURL(await res.blob());
        save(url);
        setTimeout(() => URL.revokeObjectURL(url), 30000);
      }
      toast('Download started');
    } catch (e) {
      /* e.g. the host blocks cross-origin reads — fall back to opening the file */
      try { window.open(s.src, '_blank', 'noopener'); } catch (e2) {}
      toast('Opening song file…');
    }
  });

  /* --------------------------- offline caching ---------------------------- */
  /* saves one song into the offline cache (returns true on success) */
  async function offlineSave(id) {
    const s = libMap.get(id);
    if (!s || s.user) return false; /* songs you added yourself already live on this device */
    try {
      const res = await fetch(s.src);
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const c = await caches.open('stereo-audio-v1');
      await c.put(s.src, res);
      S.offline.add(id);
      store.set('offline', Array.from(S.offline));
      return true;
    } catch (e) { return false; }
  }
  /* removes one song from the offline cache */
  async function offlineRemove(id) {
    const s = libMap.get(id);
    S.offline.delete(id);
    store.set('offline', Array.from(S.offline));
    try { const c = await caches.open('stereo-audio-v1'); if (s) await c.delete(s.src, { ignoreSearch: true }); } catch (e) {}
  }
  async function toggleOffline(id) {
    const s = libMap.get(id);
    if (!s) return;
    if (S.offline.has(id)) {
      await offlineRemove(id);
      syncOffline();
      renderList(false);
      toast(`Removed “${s.title}” from offline storage`, 2000);
    } else {
      toast(`Saving “${s.title}” for offline…`, 2200);
      if (await offlineSave(id)) {
        syncOffline();
        renderList(false);
        toast(`“${s.title}” is now saved offline! 🎉`, 2500);
      } else {
        toast(`Couldn't save “${s.title}” offline`, 3000);
      }
    }
  }

  function syncOffline() {
    const b = $('#npOffline');
    if (!b) return;
    const isSaved = S.cur && S.offline.has(S.cur);
    b.classList.toggle('is-saved', isSaved);
    b.setAttribute('aria-pressed', String(isSaved));
    b.title = isSaved ? 'Saved offline (tap to remove)' : 'Save for offline';
  }
  const npOffline = $('#npOffline');
  if (npOffline) npOffline.addEventListener('click', () => { if (S.cur) toggleOffline(S.cur); });

  /* --------------------------- now-playing sync --------------------------- */
  function syncNow() {
    const s = libMap.get(S.cur); if (!s) return;
    $('#plTitle').textContent = $('#npTitle').textContent = s.title;
    ['#plThumb', '#queueCurrThumb', '#npArt'].forEach(q => { const el = $(q); if (el) el.dataset.ini = initials(s.title); });
    $('#plGenre').textContent = $('#npGenre').textContent = s.genre;
    document.title = `${s.title} · Rishit’s Stereo`;
    $('#npDelete').hidden = !s.user;
    syncLike();
    syncOffline();
    if ($('#queueModal') && !$('#queueModal').hidden) renderQueue();
    $$('.row.playing', listEl).forEach(r => r.classList.remove('playing'));
    const row = listEl.querySelector(`.row[data-id="${s.id}"]`);
    if (row) row.classList.add('playing');
    updateProgress(); updateMediaSession();
    songSwap(s.id);
  }

  /* song change animation: the new cover, title and player-bar info slide + fade in, and the list row flashes */
  let lastSwapId = '';
  function songSwap(id) {
    if (id === lastSwapId) return;
    const first = !lastSwapId; lastSwapId = id;
    if (first || REDUCED.matches) return;
    const els = [$('.np-art'), $('.np-info'), $('.pl-meta'), $('.pl-left .thumb')].filter(Boolean);
    els.forEach(el => el.classList.remove('song-swap'));
    void document.body.offsetWidth;
    els.forEach(el => el.classList.add('song-swap'));
    clearTimeout(songSwap.t);
    songSwap.t = setTimeout(() => els.forEach(el => el.classList.remove('song-swap')), 900);
  }

  /* ---------------------------- media session ----------------------------- */
  /* Lock-screen / notification controls + keep audio alive when the phone
     screen is off. Media Session is what Android / iOS use for that UI. */
  function absUrl(path) {
    try { return new URL(path, location.href).href; } catch (e) { return path; }
  }
  function updateMediaSession() {
    if (!('mediaSession' in navigator) || typeof MediaMetadata === 'undefined') return;
    const s = libMap.get(S.cur); if (!s) return;
    const art = ART[curTheme().id]; /* drawn from the cover SVG in this theme's colours (see buildArtwork) */
    const icon = absUrl('icon.svg');
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: s.title,
        artist: s.genre || 'Rishit’s Stereo',
        album: 'Rishit’s Stereo',
        artwork: art ? [{ src: art, sizes: '512x512', type: 'image/png' }] : [{ src: icon, sizes: '512x512', type: 'image/svg+xml' }]
      });
      navigator.mediaSession.playbackState = (audio.paused && !(S.wantPlay && audio.ended)) ? 'paused' : 'playing';
    } catch (e) {}
    updatePosition();
  }
  function updatePosition() {
    if (!('mediaSession' in navigator) || !navigator.mediaSession.setPositionState) return;
    try {
      if (isFinite(audio.duration) && audio.duration > 0) {
        const pos = Math.min(Math.max(0, audio.currentTime || 0), audio.duration);
        navigator.mediaSession.setPositionState({
          duration: audio.duration,
          position: pos,
          playbackRate: audio.playbackRate || 1
        });
      }
    } catch (e) {}
  }
  if ('mediaSession' in navigator) {
    const h = (a, f) => { try { navigator.mediaSession.setActionHandler(a, f); } catch (e) {} };
    h('play', () => { S.wantPlay = true; playAudio(); });
    h('pause', () => { S.wantPlay = false; audio.pause(); });
    h('previoustrack', prev); h('nexttrack', next);
    h('seekbackward', d => skip(-((d && d.seekOffset) || 10)));
    h('seekforward', d => skip((d && d.seekOffset) || 10));
    h('seekto', d => {
      if (d && isFinite(d.seekTime)) {
        audio.currentTime = d.seekTime;
        updatePosition();
      }
    });
  }

  /* Keep playing when the screen locks / the tab is backgrounded. Phones may
     briefly pause the element; we resume if the user still wanted playback. */
  document.addEventListener('visibilitychange', () => {
    syncAutoTheme(); /* auto-change stops while the tab is hidden and starts again when it comes back */
    if (eqCtx && eqCtx.state !== 'running' && S.wantPlay) eqCtx.resume().catch(() => {});
    if (document.visibilityState === 'hidden') {
      updateMediaSession();
      if (S.wantPlay && S.cur && audio.paused) playAudio();
    } else {
      updateProgress();
      updateMediaSession();
      if (S.wantPlay && S.cur && audio.paused) playAudio();
    }
  });
  window.addEventListener('pagehide', () => { updateMediaSession(); });
  window.addEventListener('pageshow', () => {
    updateProgress();
    updateMediaSession();
    if (S.wantPlay && S.cur && audio.paused) playAudio();
  });

  /* ------------------------------- modals --------------------------------- */
  let lastFocus = null;
  function openModal(el) { lastFocus = document.activeElement; $('#toast').hidden = true; el.hidden = false; }
  function closeModal(el) { el.hidden = true; if (lastFocus && lastFocus.focus) { try { lastFocus.focus({ preventScroll: true }); } catch (e) {} } }
  $$('.modal').forEach(m => {
    m.addEventListener('mousedown', e => { if (e.target === m && !m.hasAttribute('data-lock')) closeModal(m); });
    $$('[data-close]', m).forEach(b => b.addEventListener('click', () => closeModal(m)));
  });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') {
      const open = $$('.modal').find(m => !m.hidden);
      if (open) { if (!open.hasAttribute('data-lock')) closeModal(open); } else closeSidebar();
    }
  });

  /* student-project disclaimer: shown on every fresh visit until acknowledged */
  $('#discOk').addEventListener('click', () => {
    try { sessionStorage.setItem('stereo.ack', '1'); } catch (e) {}
    $('#disclaimerModal').hidden = true;
  });

  /* ----------------------------- sleep timer ------------------------------ */
  let sleepEnd = 0, sleepInt = 0, fadeInt = 0;

  function sleepLeftMs() { return Math.max(0, sleepEnd - Date.now()); }
  function fmtLeft(ms) { const s = Math.ceil(ms / 1000); return `${pad2(Math.floor(s / 3600))}:${pad2(Math.floor((s % 3600) / 60))}:${pad2(s % 60)}`; }

  function renderSleep() {
    const active = sleepEnd > 0;
    $('#sleepActive').hidden = !active;
    if (active) $('#sleepLeft').textContent = fmtLeft(sleepLeftMs());
    $$('[data-act="timer"]').forEach(b => { b.classList.toggle('active', active); b.title = active ? `Sleep timer — ${fmtLeft(sleepLeftMs())} left` : 'Sleep timer'; });
  }
  function startSleep(minutes) {
    clearInterval(sleepInt); clearInterval(fadeInt);
    sleepEnd = Date.now() + minutes * 60000;
    sleepInt = setInterval(() => {
      const left = sleepLeftMs();
      if (left <= 0) { finishSleep(); return; }
      if (left <= 4000 && !fadeInt && !audio.paused) startFade();
      renderSleep();
    }, 500);
    renderSleep();
    const h = Math.floor(minutes / 60), m = minutes % 60;
    toast(`Sleep timer set for ${h ? h + ' hr ' : ''}${m ? m + ' min' : ''}`.trim());
  }
  function startFade() {
    const start = audio.volume; const t0 = Date.now();
    fadeInt = setInterval(() => {
      const k = 1 - (Date.now() - t0) / 3500;
      audio.volume = Math.max(0, start * k);
      if (k <= 0) { clearInterval(fadeInt); fadeInt = 0; }
    }, 80);
  }
  function finishSleep() {
    clearInterval(sleepInt); clearInterval(fadeInt); fadeInt = 0; sleepEnd = 0;
    S.wantPlay = false;
    audio.pause(); audio.volume = effVol();
    renderSleep(); toast('Sleep timer finished — music stopped', 4500);
  }
  function cancelSleep() {
    clearInterval(sleepInt); clearInterval(fadeInt); fadeInt = 0; sleepEnd = 0; audio.volume = effVol(); renderSleep();
    toast('Sleep timer cancelled', 1800);
  }
  function openSleep() { renderSleep(); $('#sleepNote').hidden = true; openModal($('#sleepModal')); }
  $('#sleepChips').addEventListener('click', e => {
    const c = e.target.closest('.chip'); if (!c) return;
    startSleep(Number(c.dataset.h) * 60); closeModal($('#sleepModal'));
  });
  $('#sleepCancel').addEventListener('click', () => { cancelSleep(); closeModal($('#sleepModal')); });
  $('#sleepForm').addEventListener('submit', e => {
    e.preventDefault();
    const h = Math.max(0, parseInt($('#cHr').value, 10) || 0);
    const m = Math.max(0, parseInt($('#cMin').value, 10) || 0);
    const total = h * 60 + m;
    const note = $('#sleepNote');
    if (total < 1) { note.textContent = 'Enter at least 1 minute.'; note.hidden = false; return; }
    if (total > 24 * 60) { note.textContent = 'Please keep it within 24 hours.'; note.hidden = false; return; }
    note.hidden = true; startSleep(total); closeModal($('#sleepModal'));
    $('#cHr').value = ''; $('#cMin').value = '';
  });

  /* ---------------------------- playback speed ---------------------------- */
  const SPEED_MIN = 0.1, SPEED_MAX = 2;
  const speedRange = $('#speedRange');
  const clampSpeed = v => {
    v = Number(v);
    if (!isFinite(v)) return 1;
    return Math.round(Math.min(SPEED_MAX, Math.max(SPEED_MIN, v)) * 100) / 100;
  };
  const fmtSpeed = v => Number(v.toFixed(2)) + 'x';
  let speed = clampSpeed(store.get('speed', 1));
  /* "Slowed" / "sped up" edits (the YouTube kind) are simply the song played slower or faster with the pitch moving along
     with the speed, like a tape or record. That is what pitchMode does: preservesPitch off. The plain speed buttons keep the
     pitch unchanged (time-stretch). All native, no extra audio file and no Web Audio, so the lock screen is unaffected. */
  const pitchMode = true; /* pitch always follows the speed */
  const SPEED_NAMES = { 0.7: 'Ultra slowed', 0.75: 'Super slowed', 0.8: 'Very slowed', 0.9: 'Slowed', 1.15: 'Sped up' };

  function renderSpeed() {
    const label = fmtSpeed(speed);
    $('#speedVal').textContent = label;
    $('#speedReset').hidden = speed === 1;
    speedRange.value = String(speed);
    speedRange.setAttribute('aria-valuetext', label);
    setRange(speedRange, (speed - SPEED_MIN) / (SPEED_MAX - SPEED_MIN));
    const lit = c => Math.abs(Number(c.dataset.s) - speed) < 0.001;
    $$('#styleChips .chip').forEach(c => c.classList.toggle('on', lit(c)));
    const nm = speed !== 1 ? (SPEED_NAMES[speed] || (speed < 1 ? 'Slowed' : 'Sped up')) : '';
    $('#speedName').textContent = nm ? ' · ' + nm : '';
    $('#speedPitchNote').textContent = speed === 1 ? 'Original pitch'
      : `Pitch ${speed < 1 ? 'lower' : 'higher'}, ${(12 * Math.log2(speed)).toFixed(1).replace(/^(\d)/, '+$1')} semitones`;
    $$('[data-act="speed"]').forEach(b => {
      b.classList.toggle('active', speed !== 1);
      b.title = 'Playback speed — ' + label;
      b.setAttribute('aria-label', 'Playback speed, ' + label);
    });
  }
  function applySpeed(v, save) {
    speed = clampSpeed(v);
    /* defaultPlaybackRate matters: loading a new song resets playbackRate to it */
    audio.defaultPlaybackRate = speed;
    audio.playbackRate = speed;
    audio.preservesPitch = false; audio.mozPreservesPitch = false; audio.webkitPreservesPitch = false; /* slower = deeper, faster = higher, like a record */
    if (save !== false) store.set('speed', speed);
    renderSpeed();
    updatePosition();
  }
  audio.addEventListener('loadstart', () => { audio.playbackRate = speed; audio.preservesPitch = audio.mozPreservesPitch = audio.webkitPreservesPitch = false; });

  function openSpeed() { renderSpeed(); openModal($('#speedModal')); }
  $('#styleChips').addEventListener('click', e => {
    const c = e.target.closest('.chip'); if (!c) return;
    applySpeed(c.dataset.s);
  });
  speedRange.addEventListener('input', () => applySpeed(speedRange.value));
  $('#speedReset').addEventListener('click', () => applySpeed(1));
  applySpeed(speed, false);

  /* ------------------------------ add a song ------------------------------ */
  const fileInput = $('#fileInput');
  let pending = [];
  let pickedCat = 'phonk';

  $('#addBtn').addEventListener('click', () => { fileInput.value = ''; fileInput.click(); });

  fileInput.addEventListener('change', () => {
    const files = Array.from(fileInput.files || []).filter(f => /^audio\//.test(f.type) || /\.(mp3|m4a|aac|wav|ogg|oga|flac|opus|webm)$/i.test(f.name));
    if (!files.length) { if (fileInput.files && fileInput.files.length) toast('Please choose an audio file (mp3).'); return; }
    pending = files;
    closeSidebar();
    const total = files.reduce((n, f) => n + f.size, 0);
    $('#fileName').textContent = files.length === 1 ? files[0].name : `${files.length} songs selected`;
    $('#fileMeta').textContent = (total / 1048576).toFixed(1) + ' MB';
    const single = files.length === 1;
    $('#nameField').hidden = !single;
    if (single) $('#songName').value = cleanName(files[0].name);
    pickCat(CAT_GENRE[S.col] ? S.col : 'phonk');
    openModal($('#addModal'));
  });
  const cleanName = n => n.replace(/\.[^.]+$/, '').replace(/[_]+/g, ' ').replace(/\s+/g, ' ').trim();

  function pickCat(c) {
    pickedCat = c;
    $$('#catChips .cat').forEach(b => b.setAttribute('aria-checked', String(b.dataset.cat === c)));
  }
  $('#catChips').addEventListener('click', e => { const b = e.target.closest('.cat'); if (b) pickCat(b.dataset.cat); });

  /* IndexedDB (keeps added songs in this browser) */
  const DB = {
    db: null,
    open() {
      if (this.db) return Promise.resolve(this.db);
      return new Promise((res, rej) => {
        if (!window.indexedDB) return rej(new Error('no idb'));
        const r = indexedDB.open('rishit-stereo', 1);
        r.onupgradeneeded = () => { if (!r.result.objectStoreNames.contains('songs')) r.result.createObjectStore('songs', { keyPath: 'id' }); };
        r.onsuccess = () => { this.db = r.result; res(r.result); };
        r.onerror = () => rej(r.error);
      });
    },
    async tx(mode, fn) {
      const db = await this.open();
      return new Promise((res, rej) => {
        const t = db.transaction('songs', mode); const st = t.objectStore('songs');
        const req = fn(st);
        t.oncomplete = () => res(req && req.result); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error);
      });
    },
    all() { return this.tx('readonly', st => st.getAll()); },
    put(rec) { return this.tx('readwrite', st => st.put(rec)); },
    del(id) { return this.tx('readwrite', st => st.delete(id)); }
  };

  const toSong = rec => ({ id: rec.id, title: rec.title, cat: rec.cat, genre: CAT_GENRE[rec.cat] || 'Other', duration: rec.duration || 0, gain: typeof rec.n === 'number' ? rec.n : undefined, src: URL.createObjectURL(rec.blob), user: true });

  const getAudioDuration = file => new Promise(res => {
    try {
      const a = new Audio(URL.createObjectURL(file));
      a.onloadedmetadata = () => { res(Math.round(a.duration) || 0); URL.revokeObjectURL(a.src); };
      a.onerror = () => { res(0); URL.revokeObjectURL(a.src); };
      setTimeout(() => res(0), 2000);
    } catch (e) { res(0); }
  });

  /* Songs you add yourself have no measured offset, so it is worked out here once: the file is decoded, its average
     loudness is estimated (LUFS-like) and brought down to the same -14 level as the built-in songs. */
  async function measureGainDb(blob) {
    try {
      if (!blob || blob.size > 30 * 1024 * 1024) return 0;
      const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return 0;
      const ctx = new AC();
      const buf = await ctx.decodeAudioData(await blob.arrayBuffer());
      ctx.close && ctx.close();
      let sum = 0, cnt = 0;
      for (let c = 0; c < buf.numberOfChannels; c++) {
        const d = buf.getChannelData(c);
        for (let i = 0; i < d.length; i += 2) { sum += d[i] * d[i]; cnt++; }
      }
      if (!cnt || sum <= 0) return 0;
      const lufs = 10 * Math.log10(sum / cnt * Math.max(1, buf.numberOfChannels)) + MEASURE_OFFSET;
      return Math.round(Math.min(0, -14 - lufs) * 10) / 10;
    } catch (e) { return 0; }
  }
  const MEASURE_OFFSET = -0.4; /* calibrated against ffmpeg loudness on the built-in songs */
  async function levelUserSong(s) {
    s.gain = 0;
    try {
      const b = await (await fetch(s.src)).blob();
      const n = await measureGainDb(b);
      s.gain = n;
      if (S.cur === s.id) applyVolume();
      const recs = await DB.all(); const rec = recs.find(r => r && r.id === s.id);
      if (rec) { rec.n = n; await DB.put(rec); }
    } catch (e) {}
  }

  $('#addConfirm').addEventListener('click', async () => {
    if (!pending.length) return;
    const files = pending; pending = [];
    closeModal($('#addModal'));
    const added = []; let savedOk = true;
    for (const f of files) {
      const title = (files.length === 1 ? $('#songName').value.trim() : '') || cleanName(f.name) || 'Untitled';
      const dur = await getAudioDuration(f);
      const n = await measureGainDb(f);
      const rec = { id: 'u' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), title, cat: pickedCat, duration: dur, n, blob: f, mime: f.type || 'audio/mpeg', added: Date.now() };
      try { await DB.put(rec); } catch (e) { savedOk = false; }
      const song = toSong(rec); userSongs.push(song); added.push(song);
    }
    rebuildLib();
    try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist(); } catch (e) {}
    S.col = pickedCat; S.query = ''; $('#search').value = '';
    showView('list', false);
    renderList(false);
    setQueueFromView();
    loadSong(added[0].id, true);
    const row = listEl.querySelector(`.row[data-id="${added[0].id}"]`);
    if (row) row.scrollIntoView({ block: 'center', behavior: 'smooth' });
    toast(savedOk
      ? (added.length === 1 ? `Added “${added[0].title}” to ${COL_TITLES[pickedCat]}` : `Added ${added.length} songs to ${COL_TITLES[pickedCat]}`)
      : 'Added for this visit only — your browser blocked saving.', 3800);
  });

  $('#npDelete').addEventListener('click', async () => {
    const s = libMap.get(S.cur); if (!s || !s.user) return;
    if (!confirm(`Remove “${s.title}” from your library on this device?`)) return;
    S.wantPlay = false;
    audio.pause();
    try { await DB.del(s.id); } catch (e) {}
    URL.revokeObjectURL(s.src);
    userSongs = userSongs.filter(x => x.id !== s.id); rebuildLib();
    S.liked.delete(s.id); store.set('liked', Array.from(S.liked));
    S.recent = S.recent.filter(x => x !== s.id); store.set('recent', S.recent);
    audio.removeAttribute('src'); audio.load();
    S.cur = null;
    const fallback = lib[0]; if (fallback) { S.cur = fallback.id; audio.src = fallback.src; }
    showView('list', false); renderList(false); syncNow();
    toast('Song removed');
  });


  /* ============================ song selection ============================
     Start:  long-press a song (touch or mouse hold), right-click it, Ctrl/Cmd-click it, or press "Select".
     Then tap songs to tick / untick (Shift-click ticks a range). The bar on top offers what to do with them.
     Leave:  the X button, Esc, the phone's back button, or untick the last song. */
  const selBar = $('#selBar'), selCount = $('#selCount');
  const selOrdered = () => {                       /* selected ids, in the order they appear in the list */
    const vis = visibleSongs().map(s => s.id);
    return vis.filter(id => sel.ids.has(id)).concat([...sel.ids].filter(id => vis.indexOf(id) < 0));
  };

  function enterSelect(id) {
    if (!sel.on) {
      sel.on = true;
      document.body.classList.add('selecting');
      try { history.pushState({ sel: 1 }, ''); } catch (e) {}  /* so the back button cancels selecting */
      listEl.querySelectorAll('.row').forEach(r => r.setAttribute('aria-selected', 'false'));
    }
    if (id) { sel.ids.add(id); sel.last = id; }
    syncSelect();
  }
  function exitSelect(fromPop) {
    if (!sel.on) return;
    sel.on = false; sel.ids.clear(); sel.last = null;
    document.body.classList.remove('selecting');
    listEl.querySelectorAll('.row').forEach(r => { r.classList.remove('selected'); r.removeAttribute('aria-selected'); });
    selBar.hidden = true;
    if (!fromPop) { try { if (history.state && history.state.sel) history.back(); } catch (e) {} }
  }
  function toggleSelect(id, range) {
    if (range && sel.last && sel.last !== id) {     /* Shift-click: everything between the last tick and this one */
      const vis = visibleSongs().map(s => s.id), a = vis.indexOf(sel.last), b = vis.indexOf(id);
      if (a >= 0 && b >= 0) vis.slice(Math.min(a, b), Math.max(a, b) + 1).forEach(x => sel.ids.add(x));
    } else if (sel.ids.has(id)) sel.ids.delete(id); else sel.ids.add(id);
    sel.last = id;
    if (!sel.ids.size) { exitSelect(); return; }    /* nothing left ticked: leave, like WhatsApp */
    syncSelect();
  }
  /* refreshes ticks, the count and which action buttons make sense for the current selection */
  function syncSelect() {
    selBar.hidden = !sel.on;
    if (!sel.on) return;
    listEl.querySelectorAll('.row').forEach(r => {
      const on = sel.ids.has(r.dataset.id);
      r.classList.toggle('selected', on); r.setAttribute('aria-selected', String(on));
    });
    const ids = selOrdered(), songs = ids.map(id => libMap.get(id)).filter(Boolean);
    selCount.textContent = ids.length === 1 ? '1 selected' : ids.length + ' selected';
    const vis = visibleSongs();
    $('#selAll').textContent = vis.length && vis.every(s => sel.ids.has(s.id)) ? 'Clear' : 'Select all';
    const dl = songs.filter(s => !s.user), allLiked = songs.every(s => S.liked.has(s.id));
    const allOffline = dl.length && dl.every(s => S.offline.has(s.id));
    $('#selLikeTxt').textContent = allLiked ? 'Unlike' : 'Like';
    $('#selOfflineTxt').textContent = allOffline ? 'Remove offline' : 'Save offline';
    $('[data-sel="offline"]', selBar).hidden = !dl.length;                 /* own songs are already on this device */
    $('[data-sel="unplaylist"]', selBar).hidden = !isPlaylistReorderable(); /* only inside a playlist you made */
    $('[data-sel="delete"]', selBar).hidden = !(songs.length && songs.every(s => s.user));
  }

  /* what each button does (selection is read first, then the mode is closed) */
  async function runSelAction(act) {
    const ids = selOrdered(), songs = ids.map(id => libMap.get(id)).filter(Boolean);
    if (!songs.length) return;
    const n = songs.length, word = n === 1 ? '1 song' : n + ' songs';
    if (act === 'playlist') { openAddToPlaylist(ids); exitSelect(); return; }
    if (act === 'delete') {
      exitSelect();
      await deleteUserSongs(ids);
      return;
    }
    exitSelect();
    if (act === 'play') {                                   /* play the selection from the first song */
      S.originalQueue = ids.slice();
      if (S.shuffle) {
        const rest = ids.slice(1);
        for (let i = rest.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [rest[i], rest[j]] = [rest[j], rest[i]]; }
        S.queue = [ids[0], ...rest];
      } else S.queue = ids.slice();
      loadSong(ids[0], true);
    } else if (act === 'next' || act === 'queue') {          /* play next = right after the current song; queue = at the end */
      if (!S.cur) { S.originalQueue = ids.slice(); S.queue = ids.slice(); loadSong(ids[0], true); return; }
      if (S.queue.indexOf(S.cur) < 0) setQueueFromView();
      for (const q of ['queue', 'originalQueue']) {
        const arr = S[q].filter(id => id === S.cur || ids.indexOf(id) < 0);
        const at = arr.indexOf(S.cur);
        if (act === 'next') arr.splice(at < 0 ? arr.length : at + 1, 0, ...ids.filter(id => id !== S.cur));
        else arr.push(...ids.filter(id => id !== S.cur));
        S[q] = arr;
      }
      toast(act === 'next' ? `${word} will play next` : `${word} added to the queue`, 2200);
    } else if (act === 'like') {
      const target = !songs.every(s => S.liked.has(s.id));    /* all liked -> unlike, otherwise like all */
      songs.forEach(s => { if (S.liked.has(s.id) !== target) toggleLike(s.id, true); });
      toast(target ? `${word} added to Liked Songs` : `${word} removed from Liked Songs`, 2000);
    } else if (act === 'offline') {
      const dl = songs.filter(s => !s.user);
      if (dl.every(s => S.offline.has(s.id))) {                /* all saved -> remove them */
        for (const s of dl) await offlineRemove(s.id);
        toast(`${dl.length === 1 ? '1 song' : dl.length + ' songs'} removed from offline storage`, 2200);
      } else {
        const todo = dl.filter(s => !S.offline.has(s.id)); let ok = 0;
        toast(`Saving ${todo.length === 1 ? '1 song' : todo.length + ' songs'} for offline…`, 2600);
        for (const s of todo) { if (await offlineSave(s.id)) ok++; }
        toast(ok === todo.length ? `${ok === 1 ? '1 song' : ok + ' songs'} saved offline! 🎉` : `Saved ${ok} of ${todo.length} offline (${todo.length - ok} failed)`, 3200);
      }
      syncOffline(); renderList(false);
    } else if (act === 'unplaylist') {
      const pl = S.playlists.find(p => 'pl:' + p.id === S.col);
      if (pl) { pl.songs = pl.songs.filter(id => ids.indexOf(id) < 0); savePlaylists(); renderList(false); toast(`${word} removed from “${pl.name}”`, 2200); }
    }
  }

  /* deletes songs you added yourself (never the built-in ones) */
  async function deleteUserSongs(ids) {
    const gone = ids.map(id => libMap.get(id)).filter(s => s && s.user);
    if (!gone.length) return;
    if (!confirm(gone.length === 1 ? `Remove “${gone[0].title}” from your library on this device?` : `Remove these ${gone.length} songs from your library on this device?`)) return;
    const wasCur = gone.some(s => s.id === S.cur);
    if (wasCur) { S.wantPlay = false; audio.pause(); }
    for (const s of gone) { try { await DB.del(s.id); } catch (e) {} URL.revokeObjectURL(s.src); S.liked.delete(s.id); }
    const set = new Set(gone.map(s => s.id));
    userSongs = userSongs.filter(x => !set.has(x.id)); rebuildLib();
    store.set('liked', Array.from(S.liked));
    S.recent = S.recent.filter(x => !set.has(x)); store.set('recent', S.recent);
    S.queue = S.queue.filter(x => !set.has(x)); S.originalQueue = S.originalQueue.filter(x => !set.has(x));
    if (wasCur) {
      audio.removeAttribute('src'); audio.load();
      S.cur = null;
      const fallback = lib[0]; if (fallback) { S.cur = fallback.id; audio.src = fallback.src; }
    }
    renderList(false); syncNow();
    toast(gone.length === 1 ? 'Song removed' : gone.length + ' songs removed');
  }

  selBar.addEventListener('click', e => {
    const b = e.target.closest('[data-sel]');
    if (b) runSelAction(b.dataset.sel);
  });
  $('#selClose').addEventListener('click', () => exitSelect());
  $('#selStart').addEventListener('click', () => enterSelect());
  $('#selAll').addEventListener('click', () => {
    const vis = visibleSongs();
    if (vis.every(s => sel.ids.has(s.id))) { exitSelect(); return; }
    vis.forEach(s => sel.ids.add(s.id)); syncSelect();
  });

  /* long-press: hold a song for ~0.5 s without moving. Works for touch and mouse; scrolling cancels it. */
  const LONG_PRESS_MS = 500;
  const stopPress = () => { clearTimeout(sel.pressTimer); sel.pressTimer = 0; $$('.row.pressing', listEl).forEach(r => r.classList.remove('pressing')); };
  listEl.addEventListener('pointerdown', e => {
    if (e.button != null && e.button !== 0) return;
    const row = e.target.closest('.row');
    if (!row || e.target.closest('button, .grip') || reorder) return;
    stopPress();
    sel.pressAt = { x: e.clientX, y: e.clientY };
    row.classList.add('pressing');
    sel.pressTimer = setTimeout(() => {
      sel.pressTimer = 0; row.classList.remove('pressing');
      sel.swallow = true; sel.longAt = Date.now();          /* the click that follows must not play / untick the song */
      setTimeout(() => { sel.swallow = false; }, 700);
      try { navigator.vibrate && navigator.vibrate(18); } catch (err) {}
      if (sel.on) toggleSelect(row.dataset.id); else enterSelect(row.dataset.id);
    }, LONG_PRESS_MS);
  });
  listEl.addEventListener('pointermove', e => {
    if (sel.pressTimer && Math.hypot(e.clientX - sel.pressAt.x, e.clientY - sel.pressAt.y) > 10) stopPress();
  });
  ['pointerup', 'pointercancel', 'pointerleave'].forEach(ev => listEl.addEventListener(ev, stopPress));
  /* right-click (desktop) also starts selecting; also stops the phone's own long-press menu */
  listEl.addEventListener('contextmenu', e => {
    const row = e.target.closest('.row');
    if (!row) return;
    e.preventDefault();
    if (Date.now() - sel.longAt < 900) return;               /* the long-press already handled it */
    if (sel.on) toggleSelect(row.dataset.id); else enterSelect(row.dataset.id);
  });
  /* keyboard: Esc leaves, Ctrl/Cmd+A selects everything shown */
  document.addEventListener('keydown', e => {
    if (!sel.on || $$('.modal').some(m => !m.hidden)) return;
    if (e.key === 'Escape') { e.preventDefault(); exitSelect(); }
    else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a' && !(e.target.matches && e.target.matches('input, textarea'))) {
      e.preventDefault(); visibleSongs().forEach(s => sel.ids.add(s.id)); syncSelect();
    }
  });

  /* ---------------------------- keyboard shortcuts ------------------------- */
  document.addEventListener('keydown', e => {
    if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
    const t = e.target;
    const typing = t.matches && t.matches('input:not([type="range"]), textarea, select, [contenteditable]');
    if (typing) return;
    const openModals = $$('.modal').filter(m => !m.hidden);
    if (openModals.length) {
      if (e.key === 'Escape' && !openModals[0].hasAttribute('data-lock')) closeModal(openModals[0]);
      return;
    }
    if (e.code === 'Space' && !(t.matches && t.matches('button, [role="button"], a, input[type="range"]'))) {
      e.preventDefault(); togglePlay();
    }
    else if (e.key === 'ArrowRight' && !(t.matches && t.matches('input[type="range"]'))) {
      e.preventDefault();
      if (e.shiftKey) next(true); else skip(5);
    }
    else if (e.key === 'ArrowLeft' && !(t.matches && t.matches('input[type="range"]'))) {
      e.preventDefault();
      if (e.shiftKey) prev(); else skip(-5);
    }
    else if (e.key === 'n' || e.key === 'N' || e.key === ']' || e.key === 'k' || e.key === 'K') {
      e.preventDefault();
      next(true);
    }
    else if (e.key === 'p' || e.key === 'P' || e.key === '[' || e.key === 'j' || e.key === 'J') {
      e.preventDefault();
      prev();
    }
    else if (e.key === 'ArrowUp' && !(t.matches && t.matches('input[type="range"]'))) {
      e.preventDefault();
      S.vol = Math.min(1, Math.round((S.vol + 0.05) * 100) / 100);
      S.muted = false;
      store.set('vol', S.vol);
      applyVolume();
      toast(`Volume ${Math.round(S.vol * 100)}%`, 1000);
    }
    else if (e.key === 'ArrowDown' && !(t.matches && t.matches('input[type="range"]'))) {
      e.preventDefault();
      S.vol = Math.max(0, Math.round((S.vol - 0.05) * 100) / 100);
      S.muted = false;
      store.set('vol', S.vol);
      applyVolume();
      toast(`Volume ${Math.round(S.vol * 100)}%`, 1000);
    }
    else if (e.key === 'm' || e.key === 'M') {
      e.preventDefault();
      S.muted = !S.muted;
      applyVolume();
      toast(S.muted ? 'Muted' : 'Unmuted', 1200);
    }
    else if (e.key === 's' || e.key === 'S') {
      e.preventDefault();
      toggleShuffle();
    }
    else if (e.key === 'r' || e.key === 'R') {
      e.preventDefault();
      cycleRepeat();
    }
    else if (e.key === 'l' || e.key === 'L') {
      e.preventDefault();
      if (S.cur) toggleLike(S.cur);
    }
    else if (e.key === '/') {
      e.preventDefault();
      const sInput = $('#search');
      if (sInput) { sInput.focus(); sInput.select(); }
    }
    else if (e.key === 'q' || e.key === 'Q') {
      e.preventDefault();
      const qModal = $('#queueModal');
      if (qModal && !qModal.hidden) closeModal(qModal); else openQueue();
    }
    else if (e.key === 'MediaTrackNext') next(true);
    else if (e.key === 'MediaTrackPrevious') prev();
  });


  /* ----------------------------- playlists -------------------------------- */
  function savePlaylists() { store.set('playlists', S.playlists); }

  function renderPlaylistNav() {
    $$('.nav-item[data-col^="pl:"]').forEach(el => {
      const li = el.closest('li');
      if (li) li.remove();
    });
    const slot = $('#playlistNavSlot');
    if (!slot || !S.playlists.length) return;
    const frag = document.createDocumentFragment();
    S.playlists.forEach(pl => {
      const li = document.createElement('li');
      li.innerHTML = '<button type="button" class="nav-item" data-col="pl:' + pl.id + '"><svg class="ico i-s"><use href="#i-circleplay"/></svg><span>' + esc(pl.name) + '</span></button>';
      frag.appendChild(li);
    });
    slot.parentNode.insertBefore(frag, slot.nextSibling);
    syncNav();
  }

  let plPickOrder = [];
  let plEditId = null; /* null = creating a new playlist; otherwise the id of the playlist songs are being added to */
  const PL_HINT_CREATE = 'Select songs in the order you want them to play. The numbers show that order.';

  const pickRowsHtml = songs => songs.map(s =>
    '<button type="button" class="pl-song-opt" data-sid="' + s.id + '" aria-pressed="false">' +
    '<span class="check" aria-hidden="true"></span><span>' + esc(s.title) + '</span></button>'
  ).join('');

  function syncPlPickMarks() {
    $$('#plSongList .pl-song-opt').forEach(b => {
      const chk = b.querySelector('.check');
      const i = plPickOrder.indexOf(b.dataset.sid);
      if (i >= 0) {
        b.classList.add('on');
        b.setAttribute('aria-pressed', 'true');
        if (chk) chk.textContent = String(i + 1);
      } else {
        b.classList.remove('on');
        b.setAttribute('aria-pressed', 'false');
        if (chk) chk.textContent = '';
      }
    });
  }

  function openCreatePlaylist() {
    const box = $('#plSongList');
    if (!box) return;
    plPickOrder = [];
    plEditId = null;
    box.innerHTML = pickRowsHtml(lib);
    $('#plEyebrow').textContent = 'NEW PLAYLIST';
    $('#plModalTitle').textContent = 'Create playlist';
    $('#plNameField').hidden = false;
    $('#plPickHint').textContent = PL_HINT_CREATE;
    $('#plConfirm').textContent = 'Create';
    $('#plName').value = '';
    openModal($('#plModal'));
    setTimeout(() => { try { $('#plName').focus(); } catch (e) {} }, 40);
  }

  /* same song picker, opened on an existing playlist: only songs that aren't in it yet are offered */
  function openAddSongsToPlaylist(plId) {
    const pl = S.playlists.find(p => p.id === plId);
    const box = $('#plSongList');
    if (!pl || !box) return;
    const have = new Set(pl.songs);
    const options = lib.filter(s => !have.has(s.id));
    if (!options.length) { toast('Every song is already in “' + pl.name + '”'); return; }
    plPickOrder = [];
    plEditId = plId;
    box.innerHTML = pickRowsHtml(options);
    box.scrollTop = 0;
    $('#plEyebrow').textContent = 'ADD SONGS';
    $('#plModalTitle').textContent = 'Add to “' + pl.name + '”';
    $('#plNameField').hidden = true;
    $('#plPickHint').textContent = 'Songs already in this playlist aren’t shown. Select songs in the order you want them added.';
    $('#plConfirm').textContent = 'Add';
    openModal($('#plModal'));
  }

  $('#plAddSongs').addEventListener('click', () => {
    const col = String(S.col);
    if (!col.startsWith('pl:')) return; /* only viewer-created playlists */
    openAddSongsToPlaylist(col.slice(3));
  });

  $('#playlistBtn').addEventListener('click', () => { closeSidebar(); openCreatePlaylist(); });

  $('#plSongList').addEventListener('click', e => {
    const b = e.target.closest('.pl-song-opt');
    if (!b) return;
    const sid = b.dataset.sid;
    const i = plPickOrder.indexOf(sid);
    if (i >= 0) plPickOrder.splice(i, 1);
    else plPickOrder.push(sid);
    syncPlPickMarks();
  });

  $('#plConfirm').addEventListener('click', () => {
    if (plEditId) {
      const pl = S.playlists.find(p => p.id === plEditId);
      if (!pl) { closeModal($('#plModal')); return; }
      const fresh = plPickOrder.filter(id => libMap.has(id) && pl.songs.indexOf(id) < 0);
      if (!fresh.length) { toast('Pick at least one song to add'); return; }
      const before = pl.songs.slice();
      pl.songs = before.concat(fresh);
      savePlaylists();
      closeModal($('#plModal'));
      plEditId = null;
      /* if this playlist is what's currently queued, let "next" reach the new songs too */
      if (S.queue.length === before.length && before.every((id, i) => S.queue[i] === id)) S.queue = pl.songs.slice();
      if (String(S.col) === 'pl:' + pl.id) renderList(false);
      toast(fresh.length === 1 ? 'Added 1 song to “' + pl.name + '”' : 'Added ' + fresh.length + ' songs to “' + pl.name + '”');
      return;
    }
    const name = ($('#plName').value || '').trim() || 'My playlist';
    const ids = plPickOrder.slice();
    const id = 'p' + Date.now().toString(36);
    S.playlists.push({ id: id, name: name, songs: ids });
    savePlaylists();
    renderPlaylistNav();
    closeModal($('#plModal'));
    toast('Playlist “' + name + '” created');
    go('pl:' + id);
  });

  /* songIds: one id or an array of ids (when several songs are selected) */
  function openAddToPlaylist(songIds) {
    const ids = [].concat(songIds).filter(id => libMap.has(id));
    if (!ids.length) return;
    if (!S.playlists.length) {
      toast('Create a playlist first');
      openCreatePlaylist();
      return;
    }
    $('#atpSong').textContent = ids.length > 1 ? `${ids.length} songs` : libMap.get(ids[0]).title;
    $('#plTargets').innerHTML = S.playlists.map(pl => {
      const have = ids.filter(id => pl.songs.indexOf(id) >= 0).length;
      const info = have === ids.length ? 'In playlist · tap to remove'
        : have ? `${have} already in · tap to add ${ids.length - have} more`
        : `${pl.songs.length} songs · tap to add`;
      return '<button type="button" class="pl-target" data-pid="' + pl.id + '" data-sid="' + ids.join('|') + '">' +
        '<span>' + esc(pl.name) + '</span><span class="meta">' + info + '</span></button>';
    }).join('');
    openModal($('#addToPlModal'));
  }

  $('#plTargets').addEventListener('click', e => {
    const b = e.target.closest('.pl-target');
    if (!b) return;
    const pl = S.playlists.find(p => p.id === b.dataset.pid);
    if (!pl) return;
    const sids = b.dataset.sid.split('|');
    if (sids.every(id => pl.songs.indexOf(id) >= 0)) {          /* all already in: remove them */
      pl.songs = pl.songs.filter(id => sids.indexOf(id) < 0);
      toast(sids.length > 1 ? `Removed ${sids.length} songs from “${pl.name}”` : 'Removed from “' + pl.name + '”');
    } else {                                                     /* otherwise add the missing ones */
      const add = sids.filter(id => pl.songs.indexOf(id) < 0);
      pl.songs.push(...add);
      toast(add.length > 1 ? `Added ${add.length} songs to “${pl.name}”` : 'Added to “' + pl.name + '”');
    }
    savePlaylists();
    openAddToPlaylist(sids);
    if (String(S.col) === 'pl:' + pl.id) renderList(false);
  });

  $('#npPlaylist').addEventListener('click', () => {
    if (!S.cur) { toast('Nothing is playing'); return; }
    openAddToPlaylist(S.cur);
  });

  $('#plDelete').addEventListener('click', () => {
    const col = String(S.col);
    if (!col.startsWith('pl:')) return; /* built-in collections can never be deleted */
    const pl = S.playlists.find(p => p.id === col.slice(3));
    if (!pl) return;
    if (!confirm(`Delete the playlist “${pl.name}”? Your songs stay in the library.`)) return;
    S.playlists = S.playlists.filter(p => p.id !== pl.id);
    savePlaylists();
    renderPlaylistNav();
    go('all');
    toast(`Playlist “${pl.name}” deleted`);
  });

  renderPlaylistNav();

  /* ------------------------------ play queue ------------------------------ */
  const queueModal = $('#queueModal');
  const queueList = $('#queueList');

  function openQueue() {
    renderQueue();
    openModal(queueModal);
  }

  function renderQueue() {
    const curSong = libMap.get(S.cur);
    if (curSong) {
      $('#queueCurrTitle').textContent = curSong.title;
      $('#queueCurrSub').textContent = `${curSong.genre}${curSong.duration ? ' · ' + fmt(curSong.duration) : ''}`;
    } else {
      $('#queueCurrTitle').textContent = '—';
      $('#queueCurrSub').textContent = '—';
    }

    const curIdx = S.queue.indexOf(S.cur);
    const upcoming = curIdx >= 0 ? S.queue.slice(curIdx + 1) : S.queue;
    $('#queueCount').textContent = String(upcoming.length);

    if (!upcoming.length) {
      queueList.innerHTML = '<p class="queue-empty">Queue is empty — songs will play from your current collection.</p>';
      return;
    }

    queueList.innerHTML = upcoming.map((id, idx) => {
      const s = libMap.get(id);
      if (!s) return '';
      const dur = s.duration ? fmt(s.duration) : '';
      return `<div class="queue-item" data-qid="${s.id}" data-idx="${curIdx + 1 + idx}">` +
        `<span class="q-idx">${pad2(idx + 1)}</span>` +
        `<span class="q-thumb" data-ini="${esc(initials(s.title))}" aria-hidden="true"></span>` +
        `<span class="q-title">${esc(s.title)}</span>` +
        (dur ? `<span class="q-dur">${dur}</span>` : '') +
        `<button type="button" class="q-del" data-qdel="${curIdx + 1 + idx}" aria-label="Remove from queue"><svg class="ico"><use href="#i-x"/></svg></button>` +
        `</div>`;
    }).join('');
  }

  queueList.addEventListener('click', e => {
    const del = e.target.closest('[data-qdel]');
    if (del) {
      e.stopPropagation();
      const idx = Number(del.dataset.qdel);
      if (idx >= 0 && idx < S.queue.length) {
        S.queue.splice(idx, 1);
        renderQueue();
      }
      return;
    }
    const item = e.target.closest('.queue-item');
    if (item && item.dataset.qid) {
      fadeTransition(() => loadSong(item.dataset.qid, true));
      renderQueue();
    }
  });

  $('#queueClearBtn').addEventListener('click', () => {
    const curIdx = S.queue.indexOf(S.cur);
    if (curIdx >= 0) S.queue = S.queue.slice(0, curIdx + 1);
    else S.queue = S.cur ? [S.cur] : [];
    renderQueue();
    toast('Upcoming queue cleared', 1600);
  });

  $('#queueShuffleBtn').addEventListener('click', () => {
    const curIdx = S.queue.indexOf(S.cur);
    const before = curIdx >= 0 ? S.queue.slice(0, curIdx + 1) : (S.cur ? [S.cur] : []);
    const after = curIdx >= 0 ? S.queue.slice(curIdx + 1) : S.queue.filter(id => id !== S.cur);
    for (let i = after.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [after[i], after[j]] = [after[j], after[i]];
    }
    S.queue = before.concat(after);
    renderQueue();
    toast('Queue shuffled', 1600);
  });

  const npQueue = $('#npQueue');
  if (npQueue) npQueue.addEventListener('click', openQueue);

  /* --------------------------- export & import ---------------------------- */
  function exportLibrary() {
    closeSidebar();
    const data = {
      version: 1,
      exportedAt: new Date().toISOString(),
      playlists: S.playlists,
      liked: Array.from(S.liked),
      recent: S.recent,
      settings: {
        theme: store.get('theme', 'dark'),
        autoTheme: AUTO.on,
        vol: S.vol,
        shuffle: S.shuffle,
        repeatMode: S.repeatMode,
        speed: speed
      }
    };
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `stereo-library-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 20000);
    toast('Library exported successfully! 📁', 2400);
  }

  const exportBtn = $('#exportBtn');
  if (exportBtn) exportBtn.addEventListener('click', exportLibrary);

  const importInput = $('#importInput');
  const importBtn = $('#importBtn');
  if (importBtn && importInput) {
    importBtn.addEventListener('click', () => {
      closeSidebar();
      importInput.value = '';
      importInput.click();
    });

    importInput.addEventListener('change', async () => {
      const file = importInput.files && importInput.files[0];
      if (!file) return;
      try {
        const text = await file.text();
        const data = JSON.parse(text);
        if (!data || typeof data !== 'object') throw new Error('Invalid JSON');
        if (Array.isArray(data.playlists)) {
          S.playlists = data.playlists;
          savePlaylists();
          renderPlaylistNav();
        }
        if (Array.isArray(data.liked)) {
          S.liked = new Set(data.liked);
          store.set('liked', Array.from(S.liked));
        }
        if (Array.isArray(data.recent)) {
          S.recent = data.recent;
          store.set('recent', S.recent);
        }
        if (data.settings) {
          if (data.settings.theme) { applyTheme(data.settings.theme); store.set('theme', data.settings.theme); }
          if (data.settings.autoTheme != null) setAutoTheme(!!data.settings.autoTheme);
          if (data.settings.vol != null) { S.vol = Number(data.settings.vol); applyVolume(); }
          if (data.settings.repeatMode) { applyRepeatMode(data.settings.repeatMode); }
          if (data.settings.speed != null) { applySpeed(data.settings.speed); }
        }
        renderList(true);
        toast('Library & playlists restored! 🎉', 3200);
      } catch (err) {
        toast('Failed to import backup file. Ensure it is a valid JSON file.', 3500);
      }
    });
  }

  /* Android app: tell the app when music plays so it keeps running with the screen off */
  if (window.StereoAndroid && window.StereoAndroid.setPlaying) {
    const notifyApp = playing => {
      try { const cur = libMap.get(S.cur); window.StereoAndroid.setPlaying(playing, cur ? cur.title : ''); } catch (e) {}
    };
    audio.addEventListener('playing', () => notifyApp(true));
    audio.addEventListener('pause', () => notifyApp(false));
  }

  /* ------------------------------ install app ----------------------------- */
  const installBtn = $('#installBtn');
  const setInstallHidden = h => { installBtn.hidden = h; };
  const inWrapper = !!(window.StereoAndroid || window.stereoDesktop); /* already running as an app */
  const standalone = () => (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) || window.navigator.standalone === true;
  let installEvent = null;

  function syncInstallBtn() {
    const can = window.isSecureContext && !inWrapper && !standalone();
    setInstallHidden(!can);
  }

  function installSteps() {
    const ua = navigator.userAgent;
    const iOS = /iphone|ipad|ipod/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    const android = /android/i.test(ua);
    const edge = /edg/i.test(ua);
    const firefox = /firefox|fxios/i.test(ua);
    const safariMac = !iOS && /Macintosh/.test(ua) && /safari/i.test(ua) && !/chrome|chromium|crios|edg|fxios/i.test(ua);
    if (iOS) return { lead: 'On iPhone and iPad, installing is done from the browser’s Share menu.', steps: [
      'Tap the <b>Share</b> button (the square with an arrow) in Safari’s toolbar.',
      'Scroll down and tap <b>Add to Home Screen</b>.',
      'Tap <b>Add</b>. Stereo now opens like any other app.'] };
    if (safariMac) return { lead: 'On Mac, Safari can add Stereo to your Dock.', steps: [
      'In the menu bar, choose <b>File → Add to Dock…</b>',
      'Click <b>Add</b>. Stereo now opens in its own window from the Dock.'] };
    if (firefox) return { lead: 'Firefox can’t install web apps.', steps: [
      'Open this page in <b>Chrome, Edge or Safari</b>.',
      'Then press <b>Install app</b> again.'] };
    if (android) return { lead: 'Installing is done from your browser’s menu.', steps: [
      'Tap the <b>⋮</b> menu in the top corner.',
      'Tap <b>Install app</b> (or <b>Add to Home screen</b>).',
      'Tap <b>Install</b>.'] };
    return { lead: 'Installing is done from your browser.', steps: [
      'Click the <b>install icon</b> at the right end of the address bar,' + (edge ? ' or open the <b>⋯</b> menu → <b>Apps → Install this site as an app</b>.' : ' or open the <b>⋮</b> menu → <b>Cast, save and share → Install page as app</b>.'),
      'Click <b>Install</b>. Stereo now opens in its own window.'] };
  }

  function showInstallHelp() {
    const h = installSteps();
    $('#installLead').textContent = h.lead;
    $('#installSteps').innerHTML = h.steps.map(t => '<li><span>' + t + '</span></li>').join('');
    openModal($('#installModal'));
  }

  window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEvent = e; syncInstallBtn(); });
  window.addEventListener('appinstalled', () => { installEvent = null; setInstallHidden(true); toast('Stereo installed 🎉', 3000); });
  if (window.matchMedia) {
    const mq = window.matchMedia('(display-mode: standalone)');
    if (mq.addEventListener) mq.addEventListener('change', syncInstallBtn);
  }
  async function onInstallClick() {
    closeSidebar();
    if (installEvent) {
      const ev = installEvent; installEvent = null; /* a saved prompt can only be used once */
      try {
        ev.prompt();
        const choice = await ev.userChoice;
        if (choice && choice.outcome === 'accepted') setInstallHidden(true);
      } catch (err) { showInstallHelp(); }
    } else showInstallHelp();
  }
  installBtn.addEventListener('click', onInstallClick);
  syncInstallBtn();

  /* ------------------------ sidebar: More options ------------------------- */
  const moreModal = $('#moreModal');
  $('#moreBtn').addEventListener('click', () => { closeSidebar(); openModal(moreModal); });
  $('.more-list', moreModal).addEventListener('click', e => {
    if (e.target.closest('button')) closeModal(moreModal); /* the option's own handler has already run */
  });

  /* ----------------------------- share Stereo ----------------------------- */
  const SHARE_URL = 'https://rishit-1010.github.io/Stereo';
  const SHARE_TEXT = "Check out Rishit's Stereo — a personal music player.";
  async function shareStereo() {
    closeSidebar();
    if (navigator.share) {
      try {
        await navigator.share({ title: "Rishit's Stereo", text: SHARE_TEXT, url: SHARE_URL });
        return;
      } catch (e) {
        if (e && e.name === 'AbortError') return;
      }
    }
    try {
      await navigator.clipboard.writeText(SHARE_URL);
      toast('Link copied — share it with anyone');
    } catch (e) {
      window.prompt('Copy this link to share Stereo:', SHARE_URL);
    }
  }
  const shareBtn = $('#shareBtn');
  if (shareBtn) shareBtn.addEventListener('click', shareStereo);

  /* offline cache + installability (only on the website; the Android / desktop apps bundle their own files) */
  if ('serviceWorker' in navigator && window.isSecureContext && !inWrapper) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }

  /* ---------------------------------- boot -------------------------------- */
  async function boot() {
    applyTheme(document.documentElement.getAttribute('data-theme') || 'dark');
    applyRepeatMode(S.repeatMode);
    syncShuffle();

    // restore the songs the visitor added on this device
    try {
      const recs = await DB.all();
      recs.sort((a, b) => a.added - b.added);
      userSongs = recs.filter(r => r && r.blob).map(toSong);
      rebuildLib();
    } catch (e) { /* no IndexedDB (private mode) — defaults only */ }

    // check cached offline audio files
    try {
      if ('caches' in window) {
        const c = await caches.open('stereo-audio-v1');
        const keys = await c.keys();
        const urls = new Set(keys.map(k => k.url));
        lib.forEach(s => {
          if (urls.has(s.src) || urls.has(new URL(s.src, location.href).href)) {
            S.offline.add(s.id);
          }
        });
      }
    } catch (e) {}

    const last = store.get('last', null);
    S.cur = libMap.has(last) ? last : (lib[0] && lib[0].id);
    setQueueFromView();
    showView('list', false);
    renderList(true);
    if (S.cur) { audio.src = libMap.get(S.cur).src; syncNow(); }
    updateProgress();
  }
  boot();
})();
