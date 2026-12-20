// ==UserScript==
// @name         X Focus
// @namespace    x-focus
// @version      2.9.2
// @description  X without video or ads, in greyscale, with a daily time budget and a check-in every 5 minutes.
// @match        https://x.com/*
// @match        https://mobile.x.com/*
// @match        https://twitter.com/*
// @match        https://mobile.twitter.com/*
// @downloadURL  https://raw.githubusercontent.com/harshbg/x-focus/main/x-focus.user.js
// @updateURL    https://raw.githubusercontent.com/harshbg/x-focus/main/x-focus.user.js
// @run-at       document-start
// @noframes
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM.getValue
// @grant        GM.setValue
// ==/UserScript==

(function () {
  'use strict';

  try { if (window.top !== window.self) return; } catch (e) { return; }
  if (!/(^|\.)(x|twitter)\.com$/.test(window.location.hostname || '')) return;
  if (window.__xFocusOn) return;
  window.__xFocusOn = true;

  var VERSION = '2.9.2';

  // Present only inside the X Focus Android app.
  var NATIVE = null;
  try { if (window.XFocusNative && typeof window.XFocusNative.getValue === 'function') NATIVE = window.XFocusNative; } catch (e) {}

  /* ------------------------------------------------------------------ */
  /* Constants                                                           */
  /* ------------------------------------------------------------------ */

  var STEP = 300;                 // seconds between check-ins (5 minutes)
  var BLOCK = 600;                // seconds per block in the progress bar (10 minutes)
  var GATE_WAIT = 3;              // seconds of black screen each time X is opened
  var REOPEN_AFTER = 15000;       // away this long (ms) counts as opening X again
  var HIST_DAYS = 14;             // days of history kept for the weekly summary
  var CHECK_WAIT = 60;            // seconds a check-in holds the screen before "Keep going" unlocks
  var KEY = 'xfocus.v1';
  var MIN_LIMIT = 5, MAX_LIMIT = 90, LIMIT_STEP = 5, DEFAULT_LIMIT = 30;
  var COLOR_CHOICES = [0, 5, 10]; // minutes of colour per day
  var ZONES = ['#4aa3ff', '#ffd60a', '#ff453a']; // first, middle and last third of the day's budget

  var PLAYER_SEL = '[data-testid="videoPlayer"], [data-testid="videoComponent"], [data-testid="previewInterstitial"]';
  var VIDEO_SEL = 'video, ' + PLAYER_SEL;
  // Things that mean "this ancestor holds more than just the video".
  var CONTENT_SEL = 'img, a, button, video, time, [role="button"], [role="link"], [data-testid="tweetText"], [data-testid="User-Name"]';
  // Long-pressing one of these inside a post shows the post in colour.
  var PICTURE_SEL = 'img, svg, canvas, [data-testid="tweetPhoto"], [data-testid="card.wrapper"], [style*="background-image"]';
  // X's own pages that move from the bottom bar into the settings screen.
  var GO_TO = [
    { label: 'Search', testid: 'AppTabBar_Explore_Link', path: '/explore' },
    { label: 'Notifications', testid: 'AppTabBar_Notifications_Link', path: '/notifications' },
    { label: 'Chat', testid: 'AppTabBar_DirectMessage_Link', path: '/messages' }
  ];
  var PENDING_TAB = 'xfocus.tab';  // sessionStorage: Home tab to select once /home has loaded
  // Counted when deciding how much of the header belongs to the Home tab strip.
  var STRIP_SEL = 'a, img, h1, h2, input, [role="link"]';

  // Greyscale is a full-screen layer under the timer, so the timer keeps its
  // colours and a hole can be cut in the layer to show one post in colour.
  var BACKDROP_OK = (function () {
    try {
      return !!(window.CSS && CSS.supports &&
        (CSS.supports('backdrop-filter', 'grayscale(1)') || CSS.supports('-webkit-backdrop-filter', 'grayscale(1)')));
    } catch (e) { return false; }
  })();

  var STUB_BOX = 'display:block!important;height:auto!important;min-height:0!important;max-height:none!important;' +
    'aspect-ratio:auto!important;padding:0!important;overflow:hidden!important;' +
    'border:1px dashed rgb(113,118,123)!important;border-radius:12px!important';
  var STUB_LABEL = 'display:block;padding:10px 14px;color:rgb(113,118,123);' +
    'font:700 12px/1.2 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;letter-spacing:.08em;text-transform:uppercase';
  var CLEAN = 'html[data-xf-clean] ';
  var ADS = 'html[data-xf-hideads] article[data-xf-ad]';
  var PAGE_CSS = [
    'html[data-xf-rootgrey]{filter:grayscale(1)!important;-webkit-filter:grayscale(1)!important}',
    'body{box-sizing:border-box!important;padding-top:var(--xf-h,0px)!important;padding-bottom:var(--xf-nb,0px)!important}',
    // Three-button bar: X's own bottom bar and the scrolling Home tab strip go.
    'html[data-xf-nav] [data-testid="BottomBar"]{display:none!important}',
    // Out of the way but still laid out, so X keeps handling its tabs.
    'html[data-xf-nav][data-xf-onhome]:not([data-xf-tabsshow]) [data-xf-tabs]{position:absolute!important;top:0!important;' +
      'left:0!important;right:0!important;opacity:0!important;pointer-events:none!important;z-index:-1!important}',
    // For a real tap the (still invisible) strip is pinned just below the timer, on top.
    'html[data-xf-nav][data-xf-onhome][data-xf-tabtap]:not([data-xf-tabsshow]) [data-xf-tabs]{position:fixed!important;' +
      'top:var(--xf-h,0px)!important;pointer-events:auto!important;z-index:2147483000!important}',
    'html[data-xf-nav][data-xf-xbar] [data-testid="BottomBar"]{display:flex!important}',
    'video,' + PLAYER_SEL + '{display:none!important}',
    '[data-xf-video]{' + STUB_BOX + ';position:relative!important;margin:4px 0!important}',
    '[data-xf-video]>*{display:none!important}',
    '[data-xf-video]::before{content:"Video hidden";' + STUB_LABEL + '}',
    'html[data-xf-hideposts] [data-xf-vpost]{display:none!important}',
    // An ad keeps its place in the feed but shows nothing of itself.
    ADS + '{' + STUB_BOX + ';margin:8px 12px!important;pointer-events:none!important}',
    ADS + '>*{display:none!important}',
    ADS + '::before{content:"Ad hidden";' + STUB_LABEL + '}',
    'a[href="/i/video"],a[href^="/i/video/"]{display:none!important}',
    // Clean mode: no Spaces, no Grok, no Premium upsells.
    CLEAN + '[data-xf-space]{' + STUB_BOX + ';position:relative!important;margin:4px 0!important}',
    CLEAN + '[data-xf-space]>*{display:none!important}',
    CLEAN + '[data-xf-space]::before{content:"Space hidden";' + STUB_LABEL + '}',
    CLEAN + '[data-xf-spacecell],' + CLEAN + '[data-testid^="SpaceDock"],' + CLEAN + 'a[href="/i/spaces"],' +
      CLEAN + 'a[href="/i/spaces/start"]{display:none!important}',
    CLEAN + '[data-testid="GrokDrawer"],' + CLEAN + 'a[href="/i/grok"],' +
      CLEAN + 'a[href^="/i/premium"],' + CLEAN + 'a[href="/i/verified-choose"],' +
      CLEAN + '[data-testid="super-upsell-UpsellCardRenderProperties"]{display:none!important}'
  ].join('\n');

  var FONT = 'system-ui,-apple-system,"Segoe UI",Roboto,sans-serif';
  var UI_CSS = [
    ':host{all:initial}',
    '*{box-sizing:border-box}',
    '[hidden]{display:none!important}',
    '.grey{position:fixed;top:0;right:0;bottom:0;left:0;pointer-events:none;' +
      '-webkit-backdrop-filter:grayscale(1);backdrop-filter:grayscale(1)}',
    '.bar{position:relative;background:#000;color:#fff;font-family:' + FONT + ';' +
      'padding:calc(env(safe-area-inset-top,0px) + 5px) 12px 7px;-webkit-user-select:none;user-select:none}',
    '.row{display:flex;align-items:center;gap:8px}',
    '.main{flex:1 1 auto;min-width:0;display:flex;align-items:center;gap:12px;background:none;border:0;color:inherit;' +
      'padding:0;margin:0;font:inherit;text-align:left;cursor:pointer;-webkit-tap-highlight-color:transparent}',
    '.time{font-size:42px;line-height:1;font-weight:900;font-variant-numeric:tabular-nums;letter-spacing:-.02em;color:var(--zone,#fff)}',
    '.meta{display:flex;flex-direction:column;gap:3px;min-width:0}',
    '.lbl{font-size:12px;font-weight:800;letter-spacing:.14em;text-transform:uppercase;line-height:1}',
    '.sub{font-size:12px;font-weight:500;color:#b5b5b5;line-height:1;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
    '.chip{flex:none;-webkit-appearance:none;appearance:none;border:1.5px solid #fff;background:transparent;color:#fff;' +
      'font:800 11px/1 ' + FONT + ';letter-spacing:.08em;text-transform:uppercase;padding:9px 10px;border-radius:999px;' +
      'font-variant-numeric:tabular-nums;cursor:pointer;-webkit-tap-highlight-color:transparent}',
    '.chip.on{background:#fff;color:#000}',
    '.segs{display:flex;gap:2px;margin-top:6px;height:6px}',
    '.seg{flex:1 1 0;min-width:0;background:#3d3d3d;position:relative;overflow:hidden;border-radius:1px}',
    '.seg b{position:absolute;top:0;right:0;bottom:0;left:0;background:#fff}',
    '.bar.low .time{animation:xfblink 1s steps(2,jump-none) infinite}',
    '.bar.flash{animation:xfflash .5s steps(2,jump-none) 5}',
    '@keyframes xfblink{50%{opacity:.25}}',
    '@keyframes xfflash{50%{background:#fff;color:#000}}',
    '.ov{position:fixed;top:0;right:0;bottom:0;left:0;background:#000;color:#fff;display:flex;flex-direction:column;' +
      'padding:calc(env(safe-area-inset-top,0px) + 24px) 24px calc(env(safe-area-inset-bottom,0px) + 24px);' +
      'overflow:auto;overscroll-behavior:contain;font-family:' + FONT + '}',
    '.in{margin:auto;display:flex;flex-direction:column;align-items:center;gap:16px;width:100%;max-width:320px;text-align:center}',
    '.big{font-size:min(44vw,200px);font-weight:900;line-height:.85;font-variant-numeric:tabular-nums;letter-spacing:-.04em}',
    '.big.mid{font-size:min(30vw,128px)}',
    '.card{width:100%;text-align:left;background:#0f0f0f;border:1px solid #2c2c2c;border-radius:14px;padding:14px 16px;' +
      'display:flex;flex-direction:column;gap:10px}',
    '.card .k{font-size:11px;font-weight:800;letter-spacing:.14em;text-transform:uppercase;color:#8a8a8a}',
    '.card .k:empty{display:none}',
    '.card .hd{font-size:17px;line-height:1.35;font-weight:700;color:#fff;margin:0;text-wrap:balance}',
    '.card .sb{font-size:14px;line-height:1.4;color:#a8a8a8;margin:0}',
    '.cards{display:flex;flex-direction:column;gap:12px;width:100%}',
    '.card .cards{gap:8px}',
    '.hrs{display:flex;align-items:flex-end;gap:2px;height:40px}',
    '.hrs i{flex:1 1 0;background:#4a4a4a;border-radius:1px}',
    '.hrs i.pk{background:#ffd60a}',
    '.axis{display:flex;justify-content:space-between;font-size:10px;color:#7d7d7d;margin-top:4px;font-variant-numeric:tabular-nums}',
    '.split{display:flex;height:10px;border-radius:5px;overflow:hidden;gap:2px}',
    '.split i{display:block;min-width:3px}',
    '.legend{display:flex;flex-wrap:wrap;gap:4px 12px;font-size:12px;color:#a8a8a8;font-variant-numeric:tabular-nums}',
    '.legend b{display:inline-block;width:8px;height:8px;border-radius:2px;margin-right:5px}',
    '.tiles{display:grid;grid-template-columns:1fr 1fr;gap:8px;width:100%}',
    '.tile{background:#0f0f0f;border:1px solid #2c2c2c;border-radius:12px;padding:12px 12px 10px;text-align:left;' +
      'display:flex;flex-direction:column;gap:4px;min-width:0}',
    '.tv{font-size:24px;font-weight:900;line-height:1.05;font-variant-numeric:tabular-nums;color:#fff;overflow-wrap:anywhere}',
    '.tile.good .tv{color:#30d158}',
    '.tl{font-size:12px;line-height:1.3;color:#9a9a9a}',
    '.rate{position:relative;height:10px;background:#262626;border-radius:5px;margin:2px 0}',
    '.rate .ci{position:absolute;top:0;bottom:0;background:rgba(74,163,255,.45);border-radius:5px}',
    '.rate .pt{position:absolute;top:-3px;width:4px;height:16px;margin-left:-2px;background:#fff;border-radius:2px}',
    '.card .k.lead{color:#30d158}',
    '.today{font-size:12px;line-height:1.4;color:#8a8a8a;margin:0;font-variant-numeric:tabular-nums}',
    '.cap{font-size:24px;font-weight:900;letter-spacing:.1em;text-transform:uppercase;line-height:1.1}',
    '.cap.small{font-size:13px;letter-spacing:.14em;margin-top:8px}',
    '.txt{font-size:17px;line-height:1.4;max-width:30ch;color:#cfcfcf;margin:0}',
    '.note{font-size:14px;line-height:1.4;max-width:34ch;color:#9a9a9a;margin:0}',
    '.btn{-webkit-appearance:none;appearance:none;border:2px solid #fff;background:#fff;color:#000;' +
      'font:800 17px/1 ' + FONT + ';padding:17px 20px;border-radius:999px;width:100%;max-width:300px;cursor:pointer;' +
      '-webkit-tap-highlight-color:transparent}',
    '.btn.ghost{background:transparent;color:#fff}',
    '.btn:disabled{opacity:.4;cursor:default}',
    '.val{font-size:48px;font-weight:900;line-height:1;font-variant-numeric:tabular-nums}',
    '.slider{-webkit-appearance:none;appearance:none;width:100%;height:44px;margin:0;background:transparent;touch-action:none;cursor:pointer}',
    '.slider::-webkit-slider-runnable-track{height:6px;background:#3d3d3d;border-radius:3px}',
    '.slider::-webkit-slider-thumb{-webkit-appearance:none;appearance:none;width:32px;height:32px;margin-top:-13px;border:0;border-radius:50%;background:#fff}',
    '.slider::-moz-range-track{height:6px;background:#3d3d3d;border-radius:3px}',
    '.slider::-moz-range-thumb{width:32px;height:32px;border:0;border-radius:50%;background:#fff}',
    '.ends{display:flex;justify-content:space-between;width:100%;font-size:12px;color:#9a9a9a;margin-top:-12px}',
    '.opts{display:flex;gap:8px;width:100%}',
    '.opts .btn{flex:1 1 0;padding:13px 0;font-size:15px;background:transparent;color:#fff;border-color:#5a5a5a}',
    '.opts .btn.sel{background:#fff;color:#000;border-color:#fff}',
    '.checks{display:flex;flex-direction:column;gap:14px;width:100%;margin-top:8px}',
    '.check{display:flex;align-items:center;gap:12px;font-size:16px;line-height:1.3;text-align:left;cursor:pointer}',
    '.check input{width:24px;height:24px;flex:none;accent-color:#fff;margin:0}',
    '.nav{position:fixed;left:0;right:0;bottom:0;display:flex;background:#000;border-top:1px solid #2a2a2a;' +
      'padding:0 env(safe-area-inset-right,0px) env(safe-area-inset-bottom,0px) env(safe-area-inset-left,0px);font-family:' + FONT + '}',
    '.nav button{flex:1 1 0;min-width:0;height:54px;display:flex;flex-direction:column;align-items:center;justify-content:center;' +
      'gap:4px;padding:0 6px;margin:0;background:none;border:0;color:#7d7d7d;font:600 11px/1 ' + FONT + ';cursor:pointer;' +
      '-webkit-tap-highlight-color:transparent}',
    '.nav button.on{color:#fff}',
    '.nav svg{display:block;width:24px;height:24px}',
    '.nav span{max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
    '.go{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;width:100%}',
    '.dump{width:100%;height:180px;background:#111;color:#ddd;border:1px solid #444;border-radius:8px;padding:8px;' +
      'font:11px/1.4 ui-monospace,monospace;white-space:pre;overflow:auto}',
    '.go .btn{max-width:none;padding:14px 4px;font-size:13px;line-height:1.2;background:transparent;color:#fff;border-color:#5a5a5a}',
    '.week{display:flex;align-items:flex-end;gap:6px;width:100%}',
    '.day{flex:1 1 0;display:flex;flex-direction:column;align-items:center;gap:4px;font-size:11px;line-height:1;color:#9a9a9a;font-variant-numeric:tabular-nums}',
    '.day i{display:block;width:100%;background:#fff;border-radius:2px}',
    '.day.x i{background:#ff453a}',
    '@media (prefers-reduced-motion:reduce){.bar.low .time,.bar.flash{animation:none}}'
  ].join('\n');

  /* ------------------------------------------------------------------ */
  /* State + storage                                                     */
  /* ------------------------------------------------------------------ */

  var DEFAULTS = {
    limitMin: 0,          // 0 = not set up yet
    pendingLimitMin: 0,   // a raised limit waiting for tomorrow
    pendingFrom: '',
    colorMin: 5,          // minutes of colour per day (0 = off)
    hidePosts: false,     // hide whole posts that contain video
    hideAds: true,
    clean: true,          // hide Grok and Premium upsells
    blackBg: true,        // ask X for its pure-black theme
    nav: true,            // three buttons (Home, Following, first list) instead of X's bottom bar
    listName: '',         // name of the first pinned list, for its button
    weekSeen: '',         // day the weekly summary was last shown
    day: '',
    usedSec: 0,
    colorUsedSec: 0,
    ackCp: 0,             // last 5-minute check-in the user dismissed
    extraSec: 0,          // extra time taken after hitting the limit
    extCount: 0,
    ts: 0
  };
  var DAILY = ['usedSec', 'colorUsedSec', 'ackCp', 'extraSec', 'extCount'];

  var state = normalize(null);
  var loaded = false;
  var dirty = 0;

  function noop() {}

  function dayKey(d) {
    function p(n) { return (n < 10 ? '0' : '') + n; }
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
  }
  function todayKey() { return dayKey(new Date()); }
  function tomorrowKey() {
    var d = new Date();
    return dayKey(new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1));
  }

  function parse(s) {
    if (!s || typeof s !== 'string') return null;
    try { var o = JSON.parse(s); return o && typeof o === 'object' ? o : null; } catch (e) { return null; }
  }

  function normalize(o) {
    var out = {}, k;
    for (k in DEFAULTS) out[k] = DEFAULTS[k];
    if (o) {
      for (k in DEFAULTS) {
        if (o[k] === undefined || o[k] === null) continue;
        if (typeof DEFAULTS[k] === 'number') { var n = Number(o[k]); if (isFinite(n) && n >= 0) out[k] = n; }
        else if (typeof DEFAULTS[k] === 'boolean') out[k] = !!o[k];
        else out[k] = String(o[k]);
      }
    }
    if (out.limitMin > MAX_LIMIT) out.limitMin = MAX_LIMIT;
    if (out.pendingLimitMin > MAX_LIMIT) out.pendingLimitMin = MAX_LIMIT;
    out.hist = cleanHist(o && o.hist);
    return out;
  }

  // Per-day totals for past days: { 'YYYY-MM-DD': { u: seconds used, x: extra-time count, c: colour seconds } }.
  function cleanHist(h) {
    var out = {};
    if (!h || typeof h !== 'object') return out;
    Object.keys(h).filter(function (k) { return /^\d{4}-\d\d-\d\d$/.test(k) && h[k] && typeof h[k] === 'object'; })
      .sort().slice(-HIST_DAYS).forEach(function (k) {
        function num(v) { v = Number(v); return isFinite(v) && v > 0 ? Math.round(v) : 0; }
        out[k] = { u: num(h[k].u), x: num(h[k].x), c: num(h[k].c) };
      });
    return out;
  }

  // Newest settings win; for the same day the larger counters win, so a
  // second tab or a cleared site storage can never hand time back.
  function merge(a, b) {
    if (!a) return b;
    if (!b) return a;
    var newer = (Number(a.ts) || 0) >= (Number(b.ts) || 0) ? a : b;
    var older = newer === a ? b : a;
    var out = normalize(newer);
    if (older.day && older.day === out.day) {
      DAILY.forEach(function (k) {
        var v = Number(older[k]);
        if (isFinite(v) && v > out[k]) out[k] = v;
      });
    }
    var oh = cleanHist(older.hist), all = {};
    Object.keys(oh).forEach(function (k) { all[k] = oh[k]; });
    Object.keys(out.hist).forEach(function (k) { all[k] = out.hist[k]; });
    out.hist = cleanHist(all);
    return out;
  }

  function gmGet() {
    try {
      if (NATIVE) return Promise.resolve(String(NATIVE.getValue(KEY) || ''));
      if (typeof GM !== 'undefined' && GM && typeof GM.getValue === 'function') {
        return Promise.resolve(GM.getValue(KEY, '')).catch(function () { return ''; });
      }
      if (typeof GM_getValue === 'function') return Promise.resolve(GM_getValue(KEY, ''));
    } catch (e) {}
    return Promise.resolve('');
  }
  function gmSet(s) {
    try {
      if (NATIVE) { NATIVE.setValue(KEY, s); return; }
      if (typeof GM !== 'undefined' && GM && typeof GM.setValue === 'function') {
        var p = GM.setValue(KEY, s);
        if (p && typeof p.catch === 'function') p.catch(noop);
      } else if (typeof GM_setValue === 'function') {
        GM_setValue(KEY, s);
      }
    } catch (e) {}
  }
  function lsGet() { try { return window.localStorage.getItem(KEY) || ''; } catch (e) { return ''; } }
  function lsSet(s) { try { window.localStorage.setItem(KEY, s); } catch (e) {} }

  function save() {
    if (!loaded) return;
    dirty = 0;
    state.ts = Date.now();
    var copy = normalize(state);
    copy.usedSec = Math.round(copy.usedSec * 10) / 10;
    copy.colorUsedSec = Math.round(copy.colorUsedSec * 10) / 10;
    var s = JSON.stringify(copy);
    gmSet(s);
    lsSet(s);
  }

  function loadState() {
    return gmGet().then(function (g) {
      var stored = merge(parse(g), parse(lsGet()));
      state = normalize(merge(stored, loaded ? state : null));
      loaded = true;
      rollover();
      applyFlags();
      ensureBlackTheme();
    });
  }

  // Returns true when a new day started.
  function rollover() {
    var today = todayKey();
    if (state.day === today) return false;
    if (state.day) {
      state.hist[state.day] = { u: state.usedSec, x: state.extCount, c: state.colorUsedSec };
      state.hist = cleanHist(state.hist);
    }
    state.day = today;
    DAILY.forEach(function (k) { state[k] = 0; });
    if (state.pendingLimitMin && state.pendingFrom && state.pendingFrom <= today) {
      state.limitMin = state.pendingLimitMin;
      state.pendingLimitMin = 0;
      state.pendingFrom = '';
    }
    save();
    return true;
  }

  function dateOf(key) {
    var p = key.split('-');
    return new Date(Number(p[0]), Number(p[1]) - 1, Number(p[2]));
  }

  // The last n days, oldest first; with today, or ending yesterday.
  function lastDays(n, withToday) {
    var out = [], now = new Date();
    for (var i = n - 1; i >= 0; i--) {
      var d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i - (withToday ? 0 : 1));
      var k = dayKey(d);
      var rec = k === state.day ? { u: state.usedSec, x: state.extCount } : (state.hist[k] || { u: 0, x: 0 });
      out.push({ key: k, letter: 'SMTWTFS'.charAt(d.getDay()), u: rec.u || 0, x: rec.x || 0 });
    }
    return out;
  }

  // The weekly summary shows itself once every seven days.
  function weekDue() {
    if (!state.weekSeen) { state.weekSeen = state.day; return false; }
    return Math.round((dateOf(state.day) - dateOf(state.weekSeen)) / 86400000) >= 7;
  }

  function budgetSec() { return state.limitMin * 60 + state.extraSec; }
  function remainingSec() { return Math.max(0, budgetSec() - state.usedSec); }
  function colorLeftSec() { return Math.max(0, state.colorMin * 60 - state.colorUsedSec); }

  // 0, 1 or 2: which third of the day's limit a moment falls in.
  function zoneAt(sec) {
    var lim = state.limitMin * 60;
    if (!lim) return 0;
    var f = sec / lim;
    return f < 1 / 3 ? 0 : f < 2 / 3 ? 1 : 2;
  }

  /* ------------------------------------------------------------------ */
  /* Usage analytics: kept on this phone only                            */
  /* ------------------------------------------------------------------ */

  var SKEY = 'xfocus.stats.v1', STATS_DAYS = 35, SESSION_GAP = 15000;
  var DAYNAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  var stats = loadStats(), statsDirty = 0, sess = null, seenKeys = {}, seenCount = 0;

  function loadStats() {
    var o = null;
    try { o = JSON.parse(window.localStorage.getItem(SKEY) || 'null'); } catch (e) {}
    if (!o || typeof o !== 'object' || !o.days || typeof o.days !== 'object') o = { v: 1, days: {} };
    if (!o.shown || typeof o.shown !== 'object') o.shown = {};
    return o;
  }

  function r1(x) { return Math.round((Number(x) || 0) * 10) / 10; }

  function saveStats() {
    statsDirty = 0;
    var keys = Object.keys(stats.days).filter(function (k) { return /^\d{4}-\d\d-\d\d$/.test(k); }).sort();
    Object.keys(stats.days).forEach(function (k) { if (keys.indexOf(k) < 0) delete stats.days[k]; });
    while (keys.length > STATS_DAYS) delete stats.days[keys.shift()];
    Object.keys(stats.shown).forEach(function (k) { if (k !== state.day) delete stats.shown[k]; });
    keys.forEach(function (k) {
      var d = sday(k);
      d.h = d.h.map(r1);
      for (var t in d.tab) d.tab[t] = r1(d.tab[t]);
      d.s = d.s.map(function (x) { return [Number(x[0]) || 0, r1(x[1]), Number(x[2]) || 0]; });
    });
    try { window.localStorage.setItem(SKEY, JSON.stringify(stats)); } catch (e) {}
  }

  // One day's record, created or repaired as needed.
  function sday(key) {
    var d = stats.days[key];
    if (!d || typeof d !== 'object') d = stats.days[key] = {};
    if (!Array.isArray(d.h) || d.h.length !== 24) d.h = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
    if (!d.tab || typeof d.tab !== 'object') d.tab = {};
    if (!Array.isArray(d.s)) d.s = [];
    if (!d.ci || typeof d.ci !== 'object') d.ci = { done: 0, go: 0 };
    if (!d.act || typeof d.act !== 'object') d.act = {};
    if (!Array.isArray(d.ext)) d.ext = [];
    ['opens', 'notNow', 'seen', 'peek', 'appOpens'].forEach(function (k) { if (typeof d[k] !== 'number') d[k] = 0; });
    ['lock', 'first', 'last'].forEach(function (k) { if (typeof d[k] !== 'number') d[k] = -1; });
    return d;
  }
  function hasDay(key) { return !!stats.days[key]; }
  function nowMin() { var n = new Date(); return n.getHours() * 60 + n.getMinutes() + n.getSeconds() / 60; }

  // Where the time is going: the three timelines, other Home tabs, posts,
  // notifications, search, chat, and everything else (profiles, lists...).
  function viewCat() {
    var p = window.location.pathname;
    if (p === '/home') {
      var t = activeTab();
      return t === 0 ? 'f' : t === 1 ? 'g' : t === 2 ? 'l' : 't';
    }
    if (/^\/[^/]+\/status\//.test(p)) return 'p';
    if (/^\/notifications/.test(p)) return 'n';
    if (/^\/(explore|search)/.test(p)) return 's';
    if (/^\/(messages|i\/chat)/.test(p)) return 'm';
    return 'u';
  }

  function track(step) {
    var key = state.day, d = sday(key), now = new Date(), min = now.getHours() * 60 + now.getMinutes();
    d.h[now.getHours()] += step;
    var c = viewCat();
    d.tab[c] = (d.tab[c] || 0) + step;
    if (d.first < 0) d.first = min;
    d.last = min;
    if (!sess || sess.day !== key || !d.s[sess.i]) startSession(key, d, min);
    d.s[sess.i][1] += step;
    trackPending(step);
    stats.lastSeen = Date.now();
    stats.lastDay = key;
    if (++statsDirty >= 5) saveStats();
  }

  // A visit starts after 15 seconds or more away from X.
  function startSession(key, d, min) {
    var last = d.s.length - 1;
    if (last >= 0 && stats.lastDay === key && Date.now() - (stats.lastSeen || 0) < SESSION_GAP) {
      sess = { day: key, i: last };
      return;
    }
    d.opens++;
    resolvePending(true);
    if (d.s.length < 80) d.s.push([min, 0, 0]);
    sess = { day: key, i: d.s.length - 1 };
  }

  function bump(field, sub) {
    if (!loaded) return;
    var d = sday(state.day);
    if (sub) d[field][sub] = (d[field][sub] || 0) + 1;
    else d[field] = (d[field] || 0) + 1;
    saveStats();
  }

  // Posts that were on screen long enough to count as seen (each once per page).
  function scanSeen() {
    if (!loaded || mode || document.visibilityState !== 'visible' || !state.limitMin || state.usedSec >= budgetSec()) return;
    var arts = document.querySelectorAll('article'), top = barH + 30, bottom = window.innerHeight - navH - 30;
    var d = null;
    for (var i = 0; i < arts.length; i++) {
      var a = arts[i];
      if (a.hasAttribute('data-xf-ad') || a.closest('[data-xf-spacecell]')) continue;
      var r = a.getBoundingClientRect();
      if (r.height < 20) continue;
      var vis = Math.min(r.bottom, bottom) - Math.max(r.top, top);
      if (vis < Math.min(r.height * 0.5, 160)) continue;
      var t = a.querySelector('a[href*="/status/"] time');
      var key = t && t.parentElement && t.parentElement.getAttribute('href');
      if (!key || seenKeys[key]) continue;
      seenKeys[key] = 1;
      seenCount++;
      d = d || sday(state.day);
      d.seen++;
      if (sess && sess.day === state.day && d.s[sess.i]) d.s[sess.i][2]++;
      statsDirty++;
    }
    if (seenCount > 5000) { seenKeys = {}; seenCount = 0; }
  }

  var ACT_SEL = '[data-testid="like"], [data-testid="retweetConfirm"], [data-testid="bookmark"], [data-testid="reply"], ' +
    '[data-testid="tweetButton"], [data-testid="tweetButtonInline"], [data-testid$="-follow"]';
  function listenForActions() {
    document.addEventListener('click', function (e) {
      if (!loaded || !e.target || !e.target.closest) return;
      var el = e.target.closest(ACT_SEL);
      if (!el) return;
      var t = el.getAttribute('data-testid') || '';
      var k = t === 'like' ? 'like' : t === 'retweetConfirm' ? 'rt' : t === 'bookmark' ? 'bm' :
        t === 'reply' ? 'replyOpen' : /-follow$/.test(t) ? 'follow' : 'post';
      bump('act', k);
    }, true);
  }

  /* ------------------------------------------------------------------ */
  /* Insights                                                            */
  /* ------------------------------------------------------------------ */

  function keyAgo(n) {
    var d = new Date();
    return dayKey(new Date(d.getFullYear(), d.getMonth(), d.getDate() - n));
  }
  // Day keys from `from` days ago to `to` days ago, oldest first.
  function keysRange(from, to) {
    var out = [];
    for (var i = from; i >= to; i--) out.push(keyAgo(i));
    return out;
  }
  function sum(a) { var s = 0; for (var i = 0; i < a.length; i++) s += Number(a[i]) || 0; return s; }
  function median(a) {
    if (!a.length) return 0;
    var b = a.slice().sort(function (x, y) { return x - y; }), m = Math.floor(b.length / 2);
    return b.length % 2 ? b[m] : (b[m - 1] + b[m]) / 2;
  }
  function totalOf(key) {
    if (key === state.day) return state.usedSec;
    if (state.hist[key]) return state.hist[key].u || 0;
    return hasDay(key) ? sum(sday(key).h) : 0;
  }
  function extOf(key) {
    if (key === state.day) return state.extCount;
    if (state.hist[key]) return state.hist[key].x || 0;
    return hasDay(key) ? sday(key).ext.length : 0;
  }
  function hadData(key) { return totalOf(key) > 0 || hasDay(key); }
  function mins(sec) {
    var m = Math.round(sec / 60);
    if (m < 60) return m + ' min';
    var hh = Math.floor(m / 60), mm = m % 60;
    return hh + ' h' + (mm ? ' ' + mm + ' min' : '');
  }
  function clock(min) {
    min = ((Math.round(min) % 1440) + 1440) % 1440;
    var hh = Math.floor(min / 60), mm = min % 60;
    return (hh % 12 || 12) + ':' + (mm < 10 ? '0' : '') + mm + ' ' + (hh < 12 ? 'am' : 'pm');
  }
  function hourName(hh) { return (hh % 12 || 12) + ' ' + (hh < 12 ? 'am' : 'pm'); }
  function pct(a, b) { return b ? Math.round(a / b * 100) : 0; }
  function num(x) { return x < 10 ? (Math.round(x * 10) / 10).toString() : String(Math.round(x)); }
  function plural(n, one, many) { return n + ' ' + (n === 1 ? one : (many || one + 's')); }
  function partOfDay(min) { return min < 720 ? 'morning' : min < 1020 ? 'afternoon' : min < 1260 ? 'evening' : 'night'; }
  function listLabel() { return state.listName || 'your list'; }

  // Everything about a set of days, from the analytics records.
  function agg(keys) {
    var a = { h: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], tab: {}, sess: [], done: 0, go: 0,
      seen: 0, act: {}, ext: [], lock: [], notNow: 0, firsts: [], days: 0 };
    keys.forEach(function (k) {
      if (!hasDay(k)) return;
      var d = sday(k);
      a.days++;
      for (var i = 0; i < 24; i++) a.h[i] += d.h[i];
      for (var t in d.tab) a.tab[t] = (a.tab[t] || 0) + d.tab[t];
      d.s.forEach(function (s) { a.sess.push({ key: k, start: s[0], sec: s[1], seen: s[2] }); });
      a.done += d.ci.done || 0;
      a.go += d.ci.go || 0;
      a.seen += d.seen;
      for (var x in d.act) a.act[x] = (a.act[x] || 0) + d.act[x];
      d.ext.forEach(function (m) { a.ext.push({ key: k, min: m }); });
      if (d.lock >= 0) a.lock.push({ key: k, min: d.lock });
      a.notNow += d.notNow;
      if (d.first >= 0) a.firsts.push({ key: k, min: d.first });
    });
    return a;
  }

  var TAB_INFO = [['f', 'For you', '#ff453a'], ['g', 'Following', '#4aa3ff'], ['l', '', '#ffd60a'], ['o', 'Everything else', '#7d7d7d']];

  function buildInsights() {
    var out = [], today = state.day, T = sday(today), now = nowMin();
    var W = keysRange(6, 0), PW = keysRange(13, 7), wk = agg(W), pw = agg(PW);
    // tone: 'win' (going well), 'cost' (what it costs) or 'mirror' (neutral). Used by the experiment.
    var TONES = { year: 'cost', projection: 'cost', longnow: 'cost', late: 'cost', quick: 'cost', opens: 'cost', volume: 'cost',
      limit: 'cost', extra: 'cost', costtoday: 'cost', streak: 'win', notnow: 'win', 'break': 'win' };
    function add(id, score, head, sub, vis, tone) {
      out.push({ id: id, score: score, j: Math.random() * 12, head: head, sub: sub || '', vis: vis || null,
        tone: tone || TONES[id] || 'mirror' });
    }
    var cur = sess && sess.day === today ? T.s[sess.i] : null;
    var wkTab = sum(Object.keys(wk.tab).map(function (k) { return wk.tab[k]; }));
    var f = wk.tab.f || 0, g = wk.tab.g || 0, l = wk.tab.l || 0, other = wkTab - f - g - l;

    // Pace of this visit against the usual.
    if (cur && cur[1] >= 120 && cur[2] >= 8) {
      var pace = cur[2] / (cur[1] / 60);
      var past = wk.sess.filter(function (s) { return s.seen > 0 && s.sec >= 60 && !(s.key === today && s.start === cur[0]); });
      var ps = sum(past.map(function (s) { return s.sec; })), pn = sum(past.map(function (s) { return s.seen; }));
      var avg = past.length >= 3 && ps > 0 ? pn / (ps / 60) : 0;
      var sub = !avg ? 'Fast scrolling is usually skimming, not reading.'
        : pace > avg * 1.25 ? Math.round((pace / avg - 1) * 100) + '% faster than your usual ' + num(avg) + ' a minute. That is skimming, not reading.'
        : pace < avg * 0.8 ? 'Slower than your usual ' + num(avg) + ' a minute: more reading, less skimming.'
        : 'About your usual pace of ' + num(avg) + ' a minute.';
      add('pace', avg && (pace > avg * 1.25 || pace < avg * 0.8) ? 86 : 72,
        'This visit: ' + plural(cur[2], 'post') + ' in ' + mins(cur[1]) + ', ' + num(pace) + ' a minute.', sub, null,
        !avg ? 'mirror' : pace > avg * 1.25 ? 'cost' : pace < avg * 0.8 ? 'win' : 'mirror');
    }

    // Which feed gets the time.
    if (wkTab >= 600) {
      var pf = pct(f, wkTab), pg = pct(g, wkTab), pl = pct(l, wkTab), po = Math.max(0, 100 - pf - pg - pl);
      var parts = [[f, 'For you', TAB_INFO[0][2]], [g, 'Following', TAB_INFO[1][2]], [l, listLabel(), TAB_INFO[2][2]], [other, 'Everything else', TAB_INFO[3][2]]];
      var head = pf >= 50 ? pf + '% of your X time this week was For you: the feed X picks for you.'
        : pg + pl >= 50 ? pg + pl + '% of your time this week went to feeds you chose: Following and ' + listLabel() + '.'
        : 'This week: For you ' + pf + '%, Following ' + pg + '%, ' + listLabel() + ' ' + pl + '%.';
      add('feeds', pf >= 50 ? 84 : 74, head,
        pf >= 50 ? 'Following and ' + listLabel() + ' together got ' + (pg + pl) + '%.' : 'Everything else (posts, notifications, search, chat, profiles): ' + po + '%.',
        { type: 'split', parts: parts }, pf >= 50 ? 'cost' : pg + pl >= 50 ? 'win' : 'mirror');
    }

    // Peak hour of the week.
    var wkH = sum(wk.h);
    if (wkH >= 1200) {
      var p = 0;
      for (var i = 1; i < 24; i++) if (wk.h[i] > wk.h[p]) p = i;
      add('peak', 66 + Math.min(14, pct(wk.h[p], wkH) / 3), 'Your heaviest hour is ' + hourName(p) + ' to ' + hourName((p + 1) % 24) + ': ' + mins(wk.h[p]) + ' this week.',
        pct(wk.h[p], wkH) + '% of all your time on X falls in that one hour.', { type: 'hours', values: wk.h, peak: p });
    }

    // Late nights.
    var lateDays = 0, lateSec = 0;
    W.forEach(function (k) {
      if (!hasDay(k)) return;
      var dh = sday(k).h, late = dh[23] + dh[0] + dh[1] + dh[2] + dh[3] + dh[4];
      if (late >= 60) lateDays++;
      lateSec += late;
    });
    if (lateDays >= 2) {
      add('late', 62 + lateDays * 4, 'You were on X after 11 pm on ' + lateDays + ' of the last 7 days.',
        mins(lateSec) + ' of late-night scrolling this week.');
    }

    // First look of the day.
    if (wk.firsts.length >= 3) {
      var fm = wk.firsts.map(function (x) { return x.min; }), early = fm.filter(function (m) { return m < 480; }).length;
      add('morning', early >= 3 ? 64 : 52, 'Your first look at X starts around ' + clock(sum(fm) / fm.length) + ' on average.',
        early >= 2 ? 'On ' + early + ' of the last ' + fm.length + ' days it was before 8 am.' : 'Earliest this week: ' + clock(Math.min.apply(null, fm)) + '.');
    }

    // How often today.
    var todaySess = T.s.slice().sort(function (a, b) { return a[0] - b[0]; });
    if (T.opens >= 3 && T.first >= 0) {
      var every = (now - T.first) / Math.max(1, T.opens - 1);
      var med = median(todaySess.map(function (s) { return s[1]; }));
      add('opens', 58 + Math.min(T.opens, 20), "You've opened X " + T.opens + ' times today, about once every ' + mins(every * 60) + '.',
        'Half of today’s visits lasted under ' + mins(Math.max(60, med)) + '. Quick, frequent checks are the habit loop.');
    }

    // Coming back soon after leaving, and the longest break.
    if (todaySess.length >= 2) {
      var quick = 0, longest = 0, from = 0, to = 0;
      for (i = 1; i < todaySess.length; i++) {
        var end = todaySess[i - 1][0] + todaySess[i - 1][1] / 60, gap = todaySess[i][0] - end;
        if (gap < 10) quick++;
        if (gap > longest) { longest = gap; from = end; to = todaySess[i][0]; }
      }
      if (quick >= 2) add('quick', 64, 'You came back within 10 minutes of leaving ' + quick + ' times today.', 'The urge to check again comes fast.');
      if (longest >= 30) add('break', 45, 'Your longest break from X today: ' + mins(longest * 60) + ', from ' + clock(from) + ' to ' + clock(to) + '.');
    }

    // Longest visit.
    if (wk.sess.length >= 5) {
      var others = wk.sess.filter(function (s) { return !(cur && s.key === today && s.start === cur[0]); });
      var top = others.reduce(function (a, b) { return b.sec > a.sec ? b : a; }, others[0]);
      if (cur && cur[1] >= 600 && cur[1] > top.sec) {
        add('longnow', 88, 'This is your longest visit this week: ' + mins(cur[1]) + ' and counting.', 'Your typical visit is ' + mins(Math.max(60, median(others.map(function (s) { return s.sec; })))) + '.');
      } else if (top && top.sec >= 300) {
        add('longest', 55, 'Your longest visit this week was ' + mins(top.sec) + ', ' + DAYNAMES[dateOf(top.key).getDay()] + ' at ' + clock(top.start) + '.',
          'A typical visit lasts ' + mins(Math.max(60, median(others.map(function (s) { return s.sec; })))) + '.');
      }
    }

    // Answers at check-ins.
    var ct = wk.done + wk.go;
    if (ct >= 4) {
      var rate = pct(wk.done, ct), prevT = pw.done + pw.go;
      add('checkins', rate < 20 ? 70 : 58, 'At check-ins this week you chose “I’m done” ' + wk.done + ' of ' + ct + ' times.',
        prevT >= 4 ? rate + '% this week, ' + pct(pw.done, prevT) + '% the week before.' : rate + '%. Every “Keep going” is a choice to stay.',
        null, rate >= 25 ? 'win' : 'mirror');
    }

    // Week against the week before.
    var lastWeek = keysRange(7, 1), weekBefore = keysRange(14, 8);
    var lwDays = lastWeek.filter(hadData).length, wbDays = weekBefore.filter(hadData).length;
    if (lwDays >= 4 && wbDays >= 4) {
      var a7 = sum(lastWeek.map(totalOf)), b7 = sum(weekBefore.map(totalOf));
      if (b7 > 0) {
        var ch = Math.round((a7 / b7 - 1) * 100);
        add('trend', 66 + Math.min(15, Math.abs(ch) / 2), 'Last 7 days: ' + mins(a7) + ', ' +
          (Math.abs(ch) < 3 ? 'about the same as the 7 days before.' : Math.abs(ch) + '% ' + (ch < 0 ? 'less' : 'more') + ' than the 7 days before.'),
          'The week before: ' + mins(b7) + '.', { type: 'days', days: lastWeek.map(function (k) { return { label: 'SMTWTFS'.charAt(dateOf(k).getDay()), sec: totalOf(k), x: extOf(k) }; }) },
          ch <= -3 ? 'win' : ch >= 3 ? 'cost' : 'mirror');
        var saved = (b7 - a7) * 365 / 7 / 3600;
        if (ch <= -10 && saved >= 5) {
          add('yearsaved', 68, 'Keep last week\u2019s pace and you win back about ' + Math.round(saved) + ' hours over a year.',
            'Compared with the week before it.', null, 'win');
        }
      }
    }

    // Days without extra time.
    var streak = 0;
    for (i = 1; i <= 30; i++) {
      var k = keyAgo(i);
      if (!hadData(k) || extOf(k) > 0) break;
      streak++;
    }
    if (streak >= 2) add('streak', 55 + Math.min(streak, 10) * 3, streak + ' days in a row without taking extra time.', state.extCount ? 'Today broke the run.' : 'Keep it going today.');

    // Hitting the limit.
    if (wk.lock.length >= 2) {
      var lockAvg = sum(wk.lock.map(function (x) { return x.min; })) / wk.lock.length;
      add('limit', 64, 'You hit your limit on ' + wk.lock.length + ' of the last 7 days, on average at ' + clock(lockAvg) + '.',
        'Most of your time runs out in the ' + partOfDay(lockAvg) + '.');
    }

    // Extra time.
    if (wk.ext.length >= 2) {
      var lateExt = wk.ext.filter(function (x) { return x.min >= 1260; }).length;
      add('extra', 60, 'You took extra time ' + wk.ext.length + ' times this week.',
        lateExt ? lateExt + ' of them after 9 pm.' : 'Usually around ' + clock(sum(wk.ext.map(function (x) { return x.min; })) / wk.ext.length) + '.');
    }

    // Watching versus taking part.
    if (T.seen >= 25) {
      var likes = T.act.like || 0, talk = (T.act.post || 0), acts = likes + talk + (T.act.rt || 0) + (T.act.bm || 0) + (T.act.follow || 0);
      add('engage', acts === 0 && T.seen >= 80 ? 80 : 62, 'Today: ' + plural(T.seen, 'post') + ' seen, ' + plural(likes, 'like') + ', ' + plural(talk, 'post or reply', 'posts or replies') + ' sent.',
        acts === 0 ? 'All watching, no taking part.' : 'One action for every ' + Math.round(T.seen / acts) + ' posts you scroll past.',
        null, acts === 0 ? 'cost' : talk > 0 ? 'win' : 'mirror');
    }

    // Day of the week.
    var month = keysRange(27, 1).filter(hadData);
    if (month.length >= 14) {
      var by = [[], [], [], [], [], [], []];
      month.forEach(function (k) { by[dateOf(k).getDay()].push(totalOf(k)); });
      var best = -1, bestAvg = 0;
      for (i = 0; i < 7; i++) {
        if (by[i].length < 2) continue;
        var av = sum(by[i]) / by[i].length;
        if (av > bestAvg) { bestAvg = av; best = i; }
      }
      if (best >= 0) {
        var rest = [];
        for (i = 0; i < 7; i++) if (i !== best) rest = rest.concat(by[i]);
        var restAvg = rest.length ? sum(rest) / rest.length : 0;
        if (restAvg && bestAvg >= restAvg * 1.3) {
          add('weekday', 60, DAYNAMES[best] + 's are your heaviest day: ' + mins(bestAvg) + ' on average.', 'Other days average ' + mins(restAvg) + '.');
        }
      }
    }

    // Today against a usual day at this hour.
    var hrNow = Math.floor(now / 60), frac = (now % 60) / 60;
    var usualDays = keysRange(7, 1).filter(function (k) { return hasDay(k) && sum(sday(k).h) > 0; });
    if (usualDays.length >= 3) {
      var usual = sum(usualDays.map(function (k) {
        var dh = sday(k).h;
        return sum(dh.slice(0, hrNow)) + dh[hrNow] * frac;
      })) / usualDays.length;
      var diff = state.usedSec - usual;
      if ((usual >= 300 || state.usedSec >= 300) && Math.abs(diff) >= 300) {
        add('pacing', 82, 'By ' + clock(now) + ' you usually have ' + mins(usual) + ' used. Today: ' + mins(state.usedSec) + '.',
          diff > 0 ? mins(diff) + ' ahead of your usual day.' : mins(-diff) + ' behind your usual day. A good day so far.',
          null, diff > 0 ? 'cost' : 'win');
      }
    }

    // Where today is heading.
    var elapsed = now - (T.first >= 0 ? T.first : now);
    if (state.usedSec >= 600 && elapsed >= 60 && remainingSec() > 120) {
      var rateUse = state.usedSec / elapsed, hit = now + remainingSec() / rateUse;
      if (hit < 1440) {
        add('projection', 70, 'At today’s pace you’ll hit your limit around ' + clock(hit) + '.',
          mins(state.usedSec) + ' used since your first visit at ' + clock(T.first) + '.');
      } else {
        add('projection', 56, 'At today’s pace you’ll end the day with about ' + mins(remainingSec() - rateUse * (1440 - now)) + ' to spare.',
          mins(state.usedSec) + ' used since ' + clock(T.first) + '.');
      }
    }

    // The year at this rate.
    if (lwDays >= 3) {
      var avgDay = sum(lastWeek.map(totalOf)) / 7;
      if (avgDay >= 300) {
        var hours = avgDay * 365 / 3600;
        add('year', 50, 'At your recent ' + mins(avgDay) + ' a day, X takes about ' + Math.round(hours) + ' hours a year.',
          'That’s ' + Math.round(hours / 16) + ' full waking days.');
      }
    }

    // Backing out at the opening screen.
    if (wk.notNow >= 1) {
      add('notnow', 48, 'You turned back at the opening screen ' + plural(wk.notNow, 'time') + ' this week.', 'Each one is a visit that didn’t happen.');
    }

    // Time outside the feeds.
    if (wkTab >= 600) {
      var outside = [['p', 'single posts'], ['n', 'notifications'], ['s', 'search'], ['m', 'chat'], ['u', 'profiles and other pages'], ['t', 'other Home tabs']]
        .map(function (x) { return { label: x[1], sec: wk.tab[x[0]] || 0 }; })
        .sort(function (a, b) { return b.sec - a.sec; });
      var outSec = sum(outside.map(function (x) { return x.sec; }));
      if (pct(outSec, wkTab) >= 15) {
        add('outside', 44, pct(outSec, wkTab) + '% of this week’s time was outside the feeds.', 'Mostly ' + outside[0].label + ': ' + mins(outside[0].sec) + '.');
      }
      if (pct(wk.tab.n || 0, wkTab) >= 10) {
        add('notifs', 50, 'Notifications took ' + mins(wk.tab.n) + ' this week, ' + pct(wk.tab.n, wkTab) + '% of your time.');
      }
    }

    // Volume scrolled.
    if (wk.seen >= 100) {
      add('volume', 50, 'You scrolled past about ' + wk.seen + ' posts in the last 7 days, ' + Math.round(wk.seen / Math.max(1, wk.days)) + ' a day.',
        'How many of them do you remember?');
    }

    // Today's shape.
    if (sum(T.h) >= 600) {
      var tp = 0;
      for (i = 1; i < 24; i++) if (T.h[i] > T.h[tp]) tp = i;
      add('todayhours', 40, 'Today’s busiest hour so far: ' + hourName(tp) + ' to ' + hourName((tp + 1) % 24) + ', with ' + mins(T.h[tp]) + '.', '', { type: 'hours', values: T.h, peak: tp });
    }

    // ---- Progress: what is going well ----
    var lim = state.limitMin * 60;
    if (lim && remainingSec() > 60) {
      var usedPct = pct(state.usedSec, budgetSec());
      if (now >= 1080 && usedPct <= 50) {
        add('leftover', 74, 'It\u2019s ' + clock(now) + ' and you\u2019ve used only ' + usedPct + '% of today\u2019s limit.', mins(remainingSec()) + ' still unused.', null, 'win');
      } else {
        add('leftover', 28, mins(remainingSec()) + ' of today\u2019s ' + state.limitMin + ' minutes are still unused.', 'Every minute you leave is time back.', null, 'win');
      }
    }
    var past7 = keysRange(7, 1).filter(hadData);
    if (lim && past7.length >= 2) {
      var under = past7.filter(function (k) { return totalOf(k) < lim && extOf(k) === 0; }).length;
      if (under >= 1) {
        add('underdays', 50 + under * 4, 'You stayed within your limit on ' + under + ' of the last ' + past7.length + ' days.',
          under === past7.length ? 'Every single one.' : 'Without taking extra time.', null, 'win');
      }
    }
    if (wk.done >= 1) {
      add('donecount', 55 + Math.min(wk.done, 10) * 2, 'You\u2019ve tapped \u201cI\u2019m done\u201d ' + plural(wk.done, 'time') + ' this week.',
        'Each one ended a visit early.', null, 'win');
    }
    var tracked = Object.keys(stats.days).concat(Object.keys(state.hist)).filter(function (k) { return /^\d{4}-\d\d-\d\d$/.test(k); }).sort();
    var firstTracked = tracked[0] || today;
    var withUse = keysRange(60, 1).filter(function (k) { return totalOf(k) > 0; });
    if (withUse.length >= 14) {
      var fwAvg = sum(withUse.slice(0, 7).map(totalOf)) / 7, lwAvg = sum(keysRange(7, 1).map(totalOf)) / 7;
      if (fwAvg > 0 && lwAvg <= fwAvg * 0.9) {
        add('firstweek', 80, 'You\u2019re on X ' + Math.round((1 - lwAvg / fwAvg) * 100) + '% less than in your first week with X Focus.',
          mins(fwAvg - lwAvg) + ' a day less: about ' + Math.round((fwAvg - lwAvg) * 365 / 3600) + ' hours a year back.', null, 'win');
      }
    }
    var zero = keysRange(7, 1).filter(function (k) { return k > firstTracked && totalOf(k) < 60; });
    if (zero.length) {
      add('zeroday', 78, 'You didn\u2019t use X on ' + DAYNAMES[dateOf(zero[zero.length - 1]).getDay()] + '.', 'A whole day without it.', null, 'win');
    } else if (past7.length >= 3) {
      var light = past7.slice().sort(function (a, b) { return totalOf(a) - totalOf(b); })[0];
      add('bestday', 50, 'Your lightest day this week: ' + DAYNAMES[dateOf(light).getDay()] + ', just ' + mins(totalOf(light)) + '.',
        'Proof it can be done.', null, 'win');
    }
    function lateOf(k) { var dh = sday(k).h; return dh[23] + dh[0] + dh[1] + dh[2] + dh[3] + dh[4]; }
    if (keysRange(21, 1).some(function (k) { return hasDay(k) && lateOf(k) >= 60; })) {
      var calm = 0;
      for (i = 1; i <= 21; i++) {
        var kk = keyAgo(i);
        if (kk < firstTracked || (hasDay(kk) && lateOf(kk) >= 60)) break;
        calm++;
      }
      if (calm >= 2) add('nolate', 60 + Math.min(calm, 10) * 3, plural(calm, 'night') + ' in a row without X after 11 pm.', 'The evenings are yours again.', null, 'win');
    }
    if ((T.act.post || 0) >= 1) {
      add('tookpart', 45, 'You took part today: ' + plural(T.act.post, 'post or reply', 'posts or replies') + ' sent.', 'Using X, not just scrolling it.', null, 'win');
    }
    if (state.usedSec >= 60 && lim) {
      add('costtoday', 20, 'Today so far: ' + mins(state.usedSec) + ', ' + pct(state.usedSec, lim) + '% of your limit.',
        plural(Math.max(1, T.appOpens || T.opens), 'open') + ', ' + plural(T.seen, 'post') + ' scrolled past.', null, 'cost');
    }

    if (T.peek >= 1) {
      add('colour', 25, 'Colour used ' + plural(T.peek, 'time') + ' today: ' + mins(state.colorUsedSec) + ' of ' + state.colorMin + ' min.');
    }

    add('today', 5, 'Today so far: ' + mins(state.usedSec) + ' in ' + plural(Math.max(1, T.opens), 'visit') + '.',
      T.seen ? plural(T.seen, 'post') + ' scrolled past.' : '');
    if (out.length < 3) {
      add('learning', 2, 'Insights build up as you use X Focus.', 'In a few days this space will show your peak hours, pace and habits.');
    }
    return out;
  }

  // A new insight each time: the best one not yet shown today, never the same twice in a row.
  function pickInsight(tone) {
    var all = buildInsights();
    if (tone) {
      var same = all.filter(function (x) { return x.tone === tone; });
      if (same.length) all = same;
    }
    var shown = stats.shown[state.day] = Array.isArray(stats.shown[state.day]) ? stats.shown[state.day] : [];
    var pool = all.filter(function (x) { return shown.indexOf(x.id) < 0 && x.id !== stats.lastId; });
    if (pool.length) {
      pool.sort(function (a, b) { return (b.score + b.j) - (a.score + a.j); });
    } else {
      pool = all.filter(function (x) { return x.id !== stats.lastId; });
      if (!pool.length) pool = all;
      pool.sort(function (a, b) { return shown.indexOf(a.id) - shown.indexOf(b.id); });
    }
    var pick = pool[0];
    var at = shown.indexOf(pick.id);
    if (at >= 0) shown.splice(at, 1);
    shown.push(pick.id);
    stats.lastId = pick.id;
    saveStats();
    return pick;
  }

  function insightCard(ins, label) {
    var kids = [h('div', { class: 'k', text: label === undefined ? 'Insight' : label }), h('p', { class: 'hd', text: ins.head })];
    if (ins.vis) kids.push(drawVis(ins.vis));
    if (ins.sub) kids.push(h('p', { class: 'sb', text: ins.sub }));
    return h('div', { class: 'card' }, kids);
  }

  function drawVis(v) {
    var i, max, el;
    if (v.type === 'hours') {
      max = Math.max.apply(null, v.values.concat([1]));
      var bars = h('div', { class: 'hrs', role: 'img', 'aria-label': 'Minutes on X by hour of the day' });
      for (i = 0; i < 24; i++) {
        el = document.createElement('i');
        el.style.height = Math.max(2, Math.round(v.values[i] / max * 40)) + 'px';
        if (i === v.peak) el.className = 'pk';
        bars.appendChild(el);
      }
      return h('div', {}, [bars, h('div', { class: 'axis' }, ['12a', '6a', '12p', '6p', '12a'].map(function (t) { return h('span', { text: t }); }))]);
    }
    if (v.type === 'split') {
      var total = sum(v.parts.map(function (p) { return p[0]; })) || 1;
      var bar = h('div', { class: 'split', role: 'img', 'aria-label': 'Share of time by feed' });
      var legend = h('div', { class: 'legend' });
      v.parts.forEach(function (p) {
        if (p[0] <= 0) return;
        el = document.createElement('i');
        el.style.flexGrow = String(p[0]);
        el.style.background = p[2];
        bar.appendChild(el);
        var sw = document.createElement('b');
        sw.style.background = p[2];
        legend.appendChild(h('span', {}, [sw, document.createTextNode(p[1] + ' ' + pct(p[0], total) + '%')]));
      });
      return h('div', { class: 'cards' }, [bar, legend]);
    }
    if (v.type === 'days') {
      max = Math.max.apply(null, v.days.map(function (d) { return d.sec; }).concat([1]));
      var chart = h('div', { class: 'week', role: 'img', 'aria-label': 'Minutes of X per day' });
      v.days.forEach(function (d) {
        el = document.createElement('i');
        el.style.height = Math.max(2, Math.round(d.sec / max * 48)) + 'px';
        chart.appendChild(h('div', { class: 'day' + (d.x ? ' x' : '') }, [h('span', { text: String(Math.round(d.sec / 60)) }), el, h('span', { text: d.label })]));
      });
      return chart;
    }
    return h('div');
  }

  function todayLine() {
    var T = sday(state.day);
    return h('p', { class: 'today', text: 'Opened ' + Math.max(1, T.appOpens || T.opens) + '\u00d7 today · ' + plural(T.seen, 'post') +
      ' seen · ' + plural(T.act.like || 0, 'like') + ' · ' + plural(T.act.post || 0, 'post or reply', 'posts or replies') + ' sent' });
  }

  function buildInsightsScreen() {
    var all = buildInsights().sort(function (a, b) { return b.score - a.score; });
    return [h('div', { class: 'cap', text: 'Your stats and patterns' }),
      h('p', { class: 'note', text: 'Worked out on this phone from how you use X. Nothing leaves it.' })]
      .concat(metricsView())
      .concat([h('div', { class: 'cap small', text: 'Patterns' }),
      h('div', { class: 'cards' }, all.map(function (x) { return insightCard(x, ''); })),
      h('button', { class: 'btn', type: 'button', text: 'Back', onclick: function () { show('settings'); } })]);
  }

  /* ------------------------------------------------------------------ */
  /* Experiment: which kind of check-in card helps most                  */
  /* ------------------------------------------------------------------ */

  // Each check-in gets one of these at random. A check-in "worked" when you tap
  // "I'm done", or leave X before the next check-in. After the test period the
  // best one is shown most often (Thompson sampling), the others now and then.
  var ARMS = [
    { id: 'plain', name: 'No card', desc: 'Just the check-in.' },
    { id: 'mirror', name: 'Patterns', desc: 'A neutral fact about how you use X.', tone: 'mirror' },
    { id: 'wins', name: 'Progress', desc: 'Something you are doing well.', tone: 'win' },
    { id: 'cost', name: 'Cost', desc: 'What the scrolling is costing you.', tone: 'cost' }
  ];
  var TEST_DAYS = 21, MIN_PER_ARM = 25, ENOUGH_PER_ARM = 60;
  var pendingRef = null;

  var INSIGHT_NAMES = {
    pace: 'Pace of this visit', feeds: 'Feed split', peak: 'Heaviest hour', late: 'Late nights', morning: 'First look of the day',
    opens: 'Opens today', quick: 'Quick returns', 'break': 'Longest break', longnow: 'Longest visit, now', longest: 'Longest visit',
    checkins: 'Check-in answers', trend: 'Week against the week before', streak: 'Days without extra time', limit: 'When the limit runs out',
    extra: 'Extra time', engage: 'Watching or taking part', weekday: 'Heaviest weekday', pacing: 'Today against a usual day',
    projection: 'Where today is heading', year: 'The year at this rate', notnow: 'Turned back at the door', outside: 'Outside the feeds',
    notifs: 'Notifications', volume: 'Posts scrolled past', todayhours: 'Today’s busiest hour', colour: 'Colour used',
    today: 'Today so far', learning: 'Getting started', leftover: 'Minutes still unused', underdays: 'Days within the limit',
    donecount: '“I’m done” taps', firstweek: 'Against your first week', bestday: 'Lightest day', zeroday: 'A day without X',
    nolate: 'Nights without X', yearsaved: 'Hours won back', tookpart: 'Taking part', costtoday: 'Today so far, against the limit'
  };

  function exp() {
    var e = stats.exp;
    if (!e || typeof e !== 'object' || !Array.isArray(e.trials)) e = stats.exp = { v: 1, start: state.day, queue: [], trials: [], pending: -1, seq: 0 };
    if (!Array.isArray(e.queue)) e.queue = [];
    if (typeof e.pending !== 'number') e.pending = -1;
    if (typeof e.seq !== 'number') e.seq = e.trials.length;
    if (!e.start || !/^\d{4}-\d\d-\d\d$/.test(e.start)) e.start = state.day;
    return e;
  }
  function armById(id) {
    for (var i = 0; i < ARMS.length; i++) if (ARMS[i].id === id) return ARMS[i];
    return ARMS[0];
  }
  function daysSince(key) { return Math.max(0, Math.round((dateOf(state.day) - dateOf(key)) / 86400000)); }

  function armResults() {
    var trials = exp().trials;
    return ARMS.map(function (a) {
      var done = trials.filter(function (x) { return x.arm === a.id && typeof x.stop === 'boolean'; });
      var stops = done.filter(function (x) { return x.stop; }).length;
      var goes = done.filter(function (x) { return x.ans === 'go'; });
      return { arm: a, n: done.length, stops: stops, rate: done.length ? stops / done.length : 0,
        after: goes.length ? sum(goes.map(function (x) { return x.after || 0; })) / goes.length : -1 };
    });
  }
  function expPhase(res) {
    var minN = Math.min.apply(null, (res || armResults()).map(function (r) { return r.n; }));
    return (daysSince(exp().start) >= TEST_DAYS && minN >= MIN_PER_ARM) || minN >= ENOUGH_PER_ARM ? 'focus' : 'test';
  }

  function randn() {
    var u = 0, v = 0;
    while (!u) u = Math.random();
    while (!v) v = Math.random();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  }
  function randGamma(k) {
    if (k < 1) return randGamma(k + 1) * Math.pow(Math.random(), 1 / k);
    var d = k - 1 / 3, c = 1 / Math.sqrt(9 * d);
    for (;;) {
      var x, v;
      do { x = randn(); v = 1 + c * x; } while (v <= 0);
      v = v * v * v;
      var u = Math.random();
      if (u < 1 - 0.0331 * x * x * x * x || Math.log(u) < 0.5 * x * x + d * (1 - v + Math.log(v))) return d * v;
    }
  }
  function randBeta(a, b) { var x = randGamma(a), y = randGamma(b); return x / (x + y); }
  function drawBest(res) {
    var best = 0, bv = -1;
    res.forEach(function (r, i) {
      var v = randBeta(1 + r.stops, 1 + r.n - r.stops);
      if (v > bv) { bv = v; best = i; }
    });
    return best;
  }
  function chanceBest(res, draws) {
    var wins = res.map(function () { return 0; });
    for (var i = 0; i < draws; i++) wins[drawBest(res)]++;
    return wins.map(function (w) { return w / draws; });
  }
  function wilson(s, n) {
    if (!n) return [0, 1];
    var z = 1.645, p = s / n, d = 1 + z * z / n, c = p + z * z / (2 * n), m = z * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n));
    return [Math.max(0, (c - m) / d), Math.min(1, (c + m) / d)];
  }

  function nextArm() {
    var e = exp(), res = armResults();
    if (expPhase(res) === 'focus') return ARMS[drawBest(res)].id;
    if (!e.queue.length) {
      e.queue = ARMS.map(function (a) { return a.id; });
      for (var i = e.queue.length - 1; i > 0; i--) {
        var j = Math.floor(Math.random() * (i + 1)), t = e.queue[i];
        e.queue[i] = e.queue[j];
        e.queue[j] = t;
      }
    }
    return e.queue.shift();
  }

  function trialBy(n) {
    var t = exp().trials;
    for (var i = t.length - 1; i >= 0; i--) if (t[i].n === n) return t[i];
    return null;
  }
  // The open question from the last "Keep going": settled by leaving (worked)
  // or by reaching the next check-in or the limit (did not).
  function resolvePending(stopped) {
    var e = exp();
    if (e.pending < 0) return;
    var t = pendingRef || trialBy(e.pending);
    e.pending = -1;
    pendingRef = null;
    if (t && typeof t.stop !== 'boolean') t.stop = stopped;
    saveStats();
  }
  function trackPending(step) {
    var e = stats.exp;
    if (!e || typeof e.pending !== 'number' || e.pending < 0) return;
    var t = pendingRef || (pendingRef = trialBy(e.pending));
    if (t) t.after = (t.after || 0) + step;
  }

  // One check-in in the experiment. Showing the same check-in again (after a
  // reload) keeps its arm and does not count twice.
  function checkinTrial(cp) {
    var e = exp();
    if (e.last && e.last.d === state.day && e.last.cp === cp) {
      var again = trialBy(e.last.n);
      if (again) return again;
    }
    resolvePending(false);
    var arm = nextArm();
    var t = { n: ++e.seq, d: state.day, m: Math.floor(nowMin()), arm: arm, id: '', s: sess ? sess.i : -1, ans: '', stop: null, after: 0 };
    e.trials.push(t);
    if (e.trials.length > 1500) e.trials.splice(0, e.trials.length - 1500);
    e.last = { d: state.day, cp: cp, n: t.n };
    saveStats();
    return t;
  }
  function answerTrial(t, ans) {
    if (!t || t.ans) return;
    // Away from X while the check-in was up, then back: that counts as stopping.
    var left = !sess || sess.i !== t.s || sess.day !== t.d;
    t.ans = left ? 'left' : ans;
    if (ans === 'done' || left) t.stop = true;
    else { exp().pending = t.n; pendingRef = t; }
    saveStats();
  }

  function buildExperiment() {
    var res = armResults(), e = exp(), phase = expPhase(res), chance = chanceBest(res, 3000);
    var total = sum(res.map(function (r) { return r.n; }));
    var lead = -1;
    chance.forEach(function (c, i) { if (lead < 0 || c > chance[lead]) lead = i; });
    var kids = [h('div', { class: 'cap', text: 'What works best' }),
      h('p', { class: 'txt', text: phase === 'test'
        ? 'Testing all four kinds of check-in equally: day ' + (daysSince(e.start) + 1) + ' of at least ' + TEST_DAYS + '.'
        : 'Doubling down: ' + ARMS[lead].name + ' is shown most often now. The others still turn up now and then, to keep checking.' }),
      h('p', { class: 'note', text: total + ' check-ins measured. A check-in worked when you tapped “I’m done” or left X before the next one.' })];
    var order = res.map(function (r, i) { return i; }).sort(function (a, b) { return chance[b] - chance[a]; });
    var cards = h('div', { class: 'cards' });
    order.forEach(function (i) {
      var r = res[i], ci = wilson(r.stops, r.n);
      var bar = h('div', { class: 'rate', role: 'img', 'aria-label': 'Worked ' + Math.round(r.rate * 100) + '% of the time' });
      var band = document.createElement('i');
      band.className = 'ci';
      band.style.left = (ci[0] * 100) + '%';
      band.style.width = ((ci[1] - ci[0]) * 100) + '%';
      var dot = document.createElement('b');
      dot.className = 'pt';
      dot.style.left = (r.rate * 100) + '%';
      bar.appendChild(band);
      if (r.n) bar.appendChild(dot);
      var leading = total >= 20 && i === lead;
      cards.appendChild(h('div', { class: 'card' }, [
        h('div', { class: 'k' + (leading ? ' lead' : ''), text: r.arm.name + (leading ? ' · leading' : '') }),
        h('p', { class: 'hd', text: r.n ? 'Worked ' + Math.round(r.rate * 100) + '% of the time (' + r.stops + ' of ' + r.n + ')' : 'Not measured yet' }),
        bar,
        h('p', { class: 'sb', text: r.arm.desc + (r.after >= 0 ? ' After “Keep going”: ' + num(r.after / 60) + ' more minutes on average.' : '') +
          ' Chance it is the best: ' + Math.round(chance[i] * 100) + '%.' })
      ]));
    });
    kids.push(cards);
    // Individual cards that have been shown a few times.
    var byId = {};
    e.trials.forEach(function (t) {
      if (!t.id || typeof t.stop !== 'boolean') return;
      var b = byId[t.id] = byId[t.id] || { n: 0, s: 0 };
      b.n++;
      if (t.stop) b.s++;
    });
    var top = Object.keys(byId).filter(function (k) { return byId[k].n >= 4; })
      .sort(function (a, b) { return byId[b].s / byId[b].n - byId[a].s / byId[a].n; }).slice(0, 6);
    if (top.length) {
      kids.push(h('div', { class: 'cap small', text: 'Cards that worked best' }));
      kids.push(h('div', { class: 'card' }, top.map(function (k) {
        return h('p', { class: 'sb', text: (INSIGHT_NAMES[k] || k) + ': ' + pct(byId[k].s, byId[k].n) + '% (' + byId[k].s + ' of ' + byId[k].n + ')' });
      })));
    }
    kids.push(h('button', { class: 'btn', type: 'button', text: 'Back', onclick: function () { show('settings'); } }));
    return kids;
  }

  /* ------------------------------------------------------------------ */
  /* Headline numbers                                                    */
  /* ------------------------------------------------------------------ */

  function tile(value, label, good) {
    return h('div', { class: 'tile' + (good ? ' good' : '') }, [h('div', { class: 'tv', text: value }), h('div', { class: 'tl', text: label })]);
  }
  function opensOf(key) {
    if (!hasDay(key)) return 0;
    var d = sday(key);
    return d.appOpens || d.opens;
  }
  function streakNoExtra() {
    var n = 0;
    for (var i = 1; i <= 60; i++) {
      var k = keyAgo(i);
      if (!hadData(k) || extOf(k) > 0) break;
      n++;
    }
    return n;
  }
  function metricsView() {
    var T = sday(state.day), W = keysRange(6, 0), wk = agg(W), lim = state.limitMin * 60;
    var opensW = sum(W.map(opensOf)), minsW = sum(W.map(totalOf)), extW = sum(W.map(extOf));
    var past = keysRange(7, 1).filter(hadData);
    var under = past.filter(function (k) { return totalOf(k) < lim && extOf(k) === 0; }).length;
    var lastWeek = keysRange(7, 1), weekBefore = keysRange(14, 8);
    var a7 = sum(lastWeek.map(totalOf)), b7 = sum(weekBefore.map(totalOf));
    var change = weekBefore.filter(hadData).length >= 4 && b7 > 0 ? Math.round((a7 / b7 - 1) * 100) : null;
    var streak = streakNoExtra(), opensT = T.appOpens || T.opens;
    var wins = [tile(String(wk.done), '“I’m done” ' + (wk.done === 1 ? 'tap' : 'taps') + ' this week', wk.done > 0),
      tile(String(wk.notNow), (wk.notNow === 1 ? 'time' : 'times') + ' you turned back at the opening screen', wk.notNow > 0),
      tile(plural(streak, 'day'), 'in a row without extra time', streak > 0)];
    wins.push(change === null ? tile(String(past.length ? under : 0), 'days within your limit this week', under > 0)
      : tile((change > 0 ? '+' : change < 0 ? '−' : '') + Math.abs(change) + '%', 'time on X against the week before', change < 0));
    return [
      h('div', { class: 'cap small', text: 'Today' }),
      h('div', { class: 'tiles' }, [tile(String(opensT), opensT === 1 ? 'time opened' : 'times opened'), tile(mins(state.usedSec), 'on X'),
        tile(String(T.seen), 'posts seen'), tile(mins(remainingSec()), 'of your limit still unused', true)]),
      h('div', { class: 'cap small', text: 'Last 7 days' }),
      h('div', { class: 'tiles' }, [tile(String(opensW), 'times opened, ' + num(opensW / 7) + ' a day'), tile(mins(minsW / 7), 'a day on average'),
        tile(under + ' of ' + past.length, 'days within your limit', under > 0), tile(String(extW), (extW === 1 ? 'time' : 'times') + ' extra time taken')]),
      h('div', { class: 'cap small', text: 'Wins' }),
      h('div', { class: 'tiles' }, wins)
    ];
  }

  // Colour for the stretch of the day from a to b seconds. A block that
  // crosses a third is split at exactly that point.
  function blockPaint(a, b) {
    var lim = state.limitMin * 60, cuts = [lim / 3, 2 * lim / 3], parts = [], from = a;
    for (var i = 0; i < cuts.length; i++) {
      if (cuts[i] > from + 0.5 && cuts[i] < b - 0.5) { parts.push([from, cuts[i]]); from = cuts[i]; }
    }
    parts.push([from, b]);
    if (parts.length === 1) return ZONES[zoneAt((a + b) / 2)];
    function pct(x) { return ((x - a) / (b - a) * 100).toFixed(1) + '%'; }
    return 'linear-gradient(to right, ' + parts.map(function (p) {
      return ZONES[zoneAt((p[0] + p[1]) / 2)] + ' ' + pct(p[0]) + ' ' + pct(p[1]);
    }).join(', ') + ')';
  }

  /* ------------------------------------------------------------------ */
  /* Page styling (greyscale fallback, video and ad removal, clean mode) */
  /* ------------------------------------------------------------------ */

  var pageStyle = null, pageAdopted = false;

  function makeStyle(css) {
    var s = document.createElement('style');
    s.setAttribute('data-xfocus', '');
    s.textContent = css;
    return s;
  }
  // A site's content policy can refuse inline <style>; the sheet is then missing.
  function cssApplied(styleEl) {
    try { return !!(styleEl.sheet && styleEl.sheet.cssRules.length); } catch (e) { return true; }
  }
  function adopt(root, css) {
    try {
      var sheet = new CSSStyleSheet();
      sheet.replaceSync(css);
      root.adoptedStyleSheets = Array.prototype.slice.call(root.adoptedStyleSheets || []).concat([sheet]);
      return true;
    } catch (e) { return false; }
  }

  function ensurePageStyle() {
    var root = document.documentElement;
    if (!root || pageAdopted) return;
    if (!pageStyle) pageStyle = makeStyle(PAGE_CSS);
    if (!pageStyle.isConnected) {
      (document.head || root).appendChild(pageStyle);
      if (!cssApplied(pageStyle) && adopt(document, PAGE_CSS)) {
        pageAdopted = true;
        pageStyle.remove();
      }
    }
  }

  function flag(name, on) {
    var root = document.documentElement;
    if (!root) return;
    if (on) { if (!root.hasAttribute(name)) root.setAttribute(name, ''); }
    else if (root.hasAttribute(name)) root.removeAttribute(name);
  }

  var loggedIn = false;
  function checkLoggedIn() {
    if (loggedIn) return true;
    try {
      if (/(^|;\s*)twid=/.test(document.cookie) ||
          document.querySelector('[data-testid="AppTabBar_Home_Link"], [data-testid="DashButton_ProfileIcon_Link"]')) {
        loggedIn = true;
      }
    } catch (e) {}
    return loggedIn;
  }

  function applyFlags() {
    flag('data-xf-hideposts', state.hidePosts);
    flag('data-xf-hideads', state.hideAds);
    flag('data-xf-clean', state.clean && checkLoggedIn());
    flag('data-xf-nav', state.nav && loggedIn);
    flag('data-xf-onhome', window.location.pathname === '/home');
  }

  /* ------------------------------------------------------------------ */
  /* Home tabs: For you, Following and the first pinned list             */
  /* ------------------------------------------------------------------ */

  var pendingTab = null;

  // The Home tab strip: a tablist with real tabs that is not part of a post
  // (photo carousels inside posts are tablists too, and come first on the page).
  function homeTablist() {
    if (window.location.pathname !== '/home') return null;
    var lists = document.querySelectorAll('[role="tablist"]');
    for (var i = 0; i < lists.length; i++) {
      var l = lists[i];
      if (l.closest('article, [data-testid="cellInnerDiv"]')) continue;
      if (l.querySelectorAll('[role="tab"]').length < 2 || hasChip(l)) continue;
      return l;
    }
    return null;
  }

  function homeTabs() {
    var list = homeTablist();
    return list ? list.querySelectorAll('[role="tab"]') : [];
  }

  // Which of the three buttons matches the current view, or -1.
  function activeTab() {
    if (window.location.pathname !== '/home') return -1;
    var tabs = homeTabs();
    for (var i = 0; i < tabs.length && i < 3; i++) if (tabs[i].getAttribute('aria-selected') === 'true') return i;
    return tabs.length ? -1 : 0;
  }

  // Marks the strip of Home tabs (and the wrappers that hold only it) so it
  // can be hidden; also learns the first list's name for its button.
  function scanTabs() {
    var list = homeTablist();
    // Drop marks left on anything that is not (or no longer) the Home strip.
    var marks = document.querySelectorAll('[data-xf-tabs]');
    for (var m = 0; m < marks.length; m++) {
      if (!list || !marks[m].contains(list)) marks[m].removeAttribute('data-xf-tabs');
    }
    if (!list) return;
    var tabs = list.querySelectorAll('[role="tab"]');
    if (tabs[2]) {
      var name = (tabs[2].textContent || '').trim();
      if (name && name.length <= 40 && name !== state.listName) { state.listName = name; save(); }
    }
    if (list.closest('[data-xf-tabs]')) return;
    var base = list.querySelectorAll(STRIP_SEL).length, cur = list;
    for (var n = 0; n < 6; n++) {
      var p = cur.parentElement;
      if (!p || p === document.body || p.tagName === 'MAIN' || p.tagName === 'HEADER') break;
      if (p.getAttribute('data-testid') === 'primaryColumn') break;
      var pos = window.getComputedStyle(p).position;
      if (pos === 'sticky' || pos === 'fixed') break;
      if (p.querySelectorAll(STRIP_SEL).length !== base) break;
      cur = p;
    }
    cur.setAttribute('data-xf-tabs', '');
  }

  var tabsShown = false, lastTabTry = '', navLog = [];
  function logNav(msg) {
    navLog.push((Date.now() % 100000 / 1000).toFixed(1) + 's ' + msg);
    if (navLog.length > 14) navLog.shift();
  }

  function short(el) {
    if (!el) return 'none';
    if (el === host) return 'X Focus';
    var t = el.getAttribute('data-testid'), r = el.getAttribute('role');
    return el.tagName.toLowerCase() + (t ? '[' + t + ']' : '') + (r ? '(' + r + ')' : '') +
      (el.childElementCount ? '' : ' "' + (el.textContent || '').trim().slice(0, 20) + '"');
  }

  // Normally the document scrolls; follow X if it scrolls something else.
  function feedScroller() {
    var se = document.scrollingElement || document.documentElement;
    if (se.scrollHeight > se.clientHeight + 50) return se;
    var cell = document.querySelector('[data-testid="primaryColumn"] [data-testid="cellInnerDiv"]');
    for (var el = cell && cell.parentElement; el && el !== document.body; el = el.parentElement) {
      var oy = window.getComputedStyle(el).overflowY;
      if ((oy === 'auto' || oy === 'scroll') && el.scrollHeight > el.clientHeight + 50) return el;
    }
    return se;
  }
  function scrollTopNow() { return feedScroller().scrollTop; }
  function toTop() {
    try { feedScroller().scrollTop = 0; } catch (e) {}
    try { window.scrollTo(0, 0); } catch (e2) {}
  }

  // A real tap from the app: the phone's own touch input at a point on the page.
  function canNativeTap() { return !!(NATIVE && typeof NATIVE.tap === 'function'); }
  function nativeTapAt(x, y) {
    var dpr = window.devicePixelRatio || 1;
    try { return NATIVE.tap(x * dpr, y * dpr) !== false; } catch (e) { return false; }
  }

  // The visible middle of an element, or null when it is off screen.
  function pointOf(el) {
    var r = el.getBoundingClientRect();
    var l = Math.max(r.left, 4), rt = Math.min(r.right, window.innerWidth - 4);
    var t = Math.max(r.top, 0), b = Math.min(r.bottom, window.innerHeight);
    if (rt - l < 8 || b - t < 4) return null;
    return { x: (l + rt) / 2, y: (t + b) / 2 };
  }

  // Synthetic tap: pointer and mouse down/up, then click, on the innermost element,
  // so a handler on any wrapper inside the tab fires.
  function pressTab(tab) {
    var spans = tab.querySelectorAll('span');
    var target = spans.length ? spans[spans.length - 1] : tab;
    var r = target.getBoundingClientRect();
    var base = { bubbles: true, cancelable: true, composed: true, view: window,
      clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, button: 0, buttons: 1 };
    function fire(Ctor, type, extra) {
      var o = {}, k;
      for (k in base) o[k] = base[k];
      for (k in extra || {}) o[k] = extra[k];
      try { target.dispatchEvent(new Ctor(type, o)); } catch (e) {}
    }
    var P = window.PointerEvent || window.MouseEvent;
    var ptr = { pointerId: 1, pointerType: 'mouse', isPrimary: true };
    fire(P, 'pointerdown', ptr);
    fire(window.MouseEvent, 'mousedown');
    ptr.buttons = 0;
    fire(P, 'pointerup', ptr);
    fire(window.MouseEvent, 'mouseup', { buttons: 0 });
    fire(window.MouseEvent, 'click', { buttons: 0 });
  }

  function tabSelected(i) {
    var t = homeTabs()[i];
    return !!t && t.getAttribute('aria-selected') === 'true';
  }

  function tryTab(i, method) {
    var tab = homeTabs()[i];
    if (!tab) return false;
    if (method === 'native') {
      flag('data-xf-tabtap', true);
      try { tab.scrollIntoView({ block: 'nearest', inline: 'center' }); } catch (e) {}
      var pt = pointOf(tab), hit = pt && document.elementFromPoint(pt.x, pt.y);
      var ok = !!(hit && tab.contains(hit)) && nativeTapAt(pt.x, pt.y);
      setTimeout(function () { flag('data-xf-tabtap', false); }, 600);
      logNav('tab ' + i + ' real tap at ' + (pt ? Math.round(pt.x) + ',' + Math.round(pt.y) : '-') +
        ' on ' + short(hit) + (ok ? '' : ' (not sent)'));
      return ok;
    }
    if (method === 'click') tab.click();
    else pressTab(tab);
    logNav('tab ' + i + ' ' + method);
    return true;
  }

  // Switches the Home timeline to tab i, trying a real tap first when the app offers it.
  function selectTab(i) {
    var tabs = homeTabs();
    if (!tabs.length) { logNav('no tabs on the page'); return false; }
    if (i >= tabs.length) {
      note(i === 2 ? 'Pin a list in X to use this button' : 'That tab is missing');
      return true;
    }
    toTop();
    var methods = (canNativeTap() ? ['native'] : []).concat(['press', 'click']);
    (function next(k) {
      if (k >= methods.length) {
        lastTabTry = 'tab ' + i + ': nothing worked';
        note('Could not switch tabs. Settings → Copy page details');
        return;
      }
      setTimeout(function () {
        if (!tryTab(i, methods[k])) { next(k + 1); return; }
        setTimeout(function () {
          if (!tabSelected(i)) { next(k + 1); return; }
          lastTabTry = 'tab ' + i + ': switched by ' + methods[k];
          toTop();
          if (bar && loaded) render();
        }, 700);
      }, k === 0 ? 300 : 0);
    })(0);
    return true;
  }

  // X's "Show 12 posts" button above the feed, when new posts are waiting.
  function newPostsButton() {
    var col = document.querySelector('[data-testid="primaryColumn"]') || document.body;
    var btns = col.querySelectorAll('[role="button"], button');
    for (var i = 0; i < btns.length && i < 300; i++) {
      var t = (btns[i].textContent || '').trim(), a = btns[i].getAttribute('aria-label') || '';
      if (/^show \d[\d,.]*[km]? (new )?posts?$/i.test(t) || /new posts/i.test(a)) return btns[i];
    }
    return null;
  }

  // Loads new posts the way X's own Home icon does.
  function refreshFeed() {
    var pill = newPostsButton();
    if (pill) { pill.click(); logNav('home: new posts button'); return; }
    var link = document.querySelector('[data-testid="AppTabBar_Home_Link"]');
    if (!link) { logNav('home: no X home link'); return; }
    note('Checking for new posts');
    if (!canNativeTap()) { link.click(); logNav('home: X home link click'); return; }
    flag('data-xf-xbar', true);
    navEl.style.visibility = 'hidden';
    setTimeout(function () {
      var pt = pointOf(link), hit = pt && document.elementFromPoint(pt.x, pt.y);
      var ok = !!(hit && link.contains(hit)) && nativeTapAt(pt.x, pt.y);
      logNav('home: real tap on X home at ' + (pt ? Math.round(pt.x) + ',' + Math.round(pt.y) : '-') +
        ' on ' + short(hit) + (ok ? '' : ' (not sent)'));
      setTimeout(function () {
        flag('data-xf-xbar', false);
        navEl.style.visibility = '';
        if (!ok) link.click();
      }, 400);
    }, 80);
  }

  // Home: For you, scrolled to the first post; tapped again at the top, new posts.
  function goHome() {
    if (homeTabs().length && !tabSelected(0)) { selectTab(0); return; }
    if (scrollTopNow() > 10) { toTop(); logNav('home: to top'); return; }
    refreshFeed();
  }

  function openTab(i) {
    if (mode) { logNav('button ' + i + ' ignored: ' + mode + ' screen up'); return; }
    endPeek();
    if (window.location.pathname === '/home') {
      if (i === 0) { goHome(); render(); return; }
      if (selectTab(i)) { render(); return; }
    }
    logNav('loading Home for tab ' + i);
    pendingTab = { i: i, until: Date.now() + 8000 };
    try { window.sessionStorage.setItem(PENDING_TAB, String(i)); } catch (e) {}
    if (window.location.pathname !== '/home') {
      var home = document.querySelector('[data-testid="AppTabBar_Home_Link"]');
      if (home) home.click();
      else window.location.assign('/home');
    }
  }

  // Finishes a button press that had to load Home first.
  function tryPendingTab() {
    if (!pendingTab) {
      try {
        var v = window.sessionStorage.getItem(PENDING_TAB);
        if (v !== null) pendingTab = { i: Number(v) || 0, until: Date.now() + 8000 };
      } catch (e) {}
    }
    if (!pendingTab) return;
    var done = Date.now() > pendingTab.until ||
      (window.location.pathname === '/home' && selectTab(pendingTab.i));
    if (!done) return;
    pendingTab = null;
    try { window.sessionStorage.removeItem(PENDING_TAB); } catch (e) {}
    if (bar && loaded) render();
  }

  // Taps on the three buttons are taken at the window, before X's own handlers.
  var lastNavTap = 0, navTouches = 0, navClicks = 0;
  function navIndexOf(e) {
    if (!navEl || navEl.hidden) return -1;
    var path = e.composedPath ? e.composedPath() : [];
    for (var k = 0; k < path.length && k < 8; k++) {
      for (var j = 0; j < navBtns.length; j++) if (path[k] === navBtns[j].el) return j;
    }
    return -1;
  }
  function listenForNav() {
    function guard(e) { if (navIndexOf(e) >= 0) e.stopPropagation(); }
    function onTap(e, kind) {
      var i = navIndexOf(e);
      if (i < 0) return;
      e.stopPropagation();
      if (e.cancelable) e.preventDefault();
      if (kind === 'touch') navTouches++; else navClicks++;
      if (Date.now() - lastNavTap < 450) return;
      lastNavTap = Date.now();
      logNav('button ' + i + ' tapped (' + kind + ')');
      openTab(i);
    }
    ['touchstart', 'pointerdown', 'mousedown', 'pointerup', 'mouseup'].forEach(function (t) {
      window.addEventListener(t, guard, true);
    });
    window.addEventListener('touchend', function (e) { onTap(e, 'touch'); }, { capture: true, passive: false });
    window.addEventListener('click', function (e) { onTap(e, 'click'); }, true);
  }

  function isHScroller(el) {
    if (el.scrollWidth <= el.clientWidth + 20) return false;
    var ox = window.getComputedStyle(el).overflowX;
    return ox === 'auto' || ox === 'scroll';
  }

  var NOT_CAROUSEL = 'article, [data-testid="cellInnerDiv"], [role="tab"]';

  // The live Spaces bar, and any other sideways-scrolling strip in the feed that is
  // not a post: the cell that holds it is hidden.
  function scanCarousels() {
    if (!state.clean) return;
    var col = document.querySelector('[data-testid="primaryColumn"]') || document.body;
    var cells = col.querySelectorAll('[data-testid="cellInnerDiv"]:not([data-xf-spacecell])');
    for (var i = 0; i < cells.length; i++) {
      var cell = cells[i], len = (cell.textContent || '').length;
      if (cell.__xfLen === len) continue;
      cell.__xfLen = len;
      if (cell.querySelector('article')) continue;
      var divs = cell.querySelectorAll('div');
      for (var j = 0; j < divs.length && j < 400; j++) {
        if (isHScroller(divs[j]) && !divs[j].querySelector('[role="tab"]')) {
          cell.setAttribute('data-xf-spacecell', '');
          break;
        }
      }
    }
    // A strip that sits above the feed rather than in it.
    if (window.scrollY > 4 || !document.elementsFromPoint) return;
    var w = window.innerWidth, seen = new Set();
    for (var y = barH + 40; y < barH + 300; y += 25) {
      for (var x = w * 0.3; x <= w * 0.7; x += w * 0.4) {
        var els;
        try { els = document.elementsFromPoint(x, y); } catch (e) { els = []; }
        for (var k = 0; k < els.length && k < 6; k++) {
          for (var el = els[k]; el && el !== document.body && el !== col; el = el.parentElement) {
            if (seen.has(el)) break;
            seen.add(el);
            if (el === host || el.closest('article, [data-xf-tabs], [data-xf-spacecell]')) break;
            if (!isHScroller(el) || el.querySelector(NOT_CAROUSEL)) continue;
            var cur = el, base = el.querySelectorAll(STRIP_SEL).length;
            for (var n = 0; n < 6; n++) {
              var p = cur.parentElement;
              if (!p || p === col || p === document.body || p.querySelector(NOT_CAROUSEL)) break;
              var pos = window.getComputedStyle(p).position;
              if (pos === 'fixed' || pos === 'sticky' || p.querySelectorAll(STRIP_SEL).length !== base) break;
              cur = p;
            }
            cur.setAttribute('data-xf-spacecell', '');
            break;
          }
        }
      }
    }
  }

  // Space reserved for the hidden tab strip: a container that kept its height,
  // an empty spacer above the feed, or padding on the feed.
  var gapFixes = [];
  function setFix(el, prop, value) {
    var known = gapFixes.some(function (f) { return f.el === el && f.prop === prop; });
    if (!known) gapFixes.push({ el: el, prop: prop, orig: el.style.getPropertyValue(prop), prio: el.style.getPropertyPriority(prop) });
    el.style.setProperty(prop, value, 'important');
  }
  function restoreGap() {
    gapFixes.forEach(function (f) {
      if (f.orig) f.el.style.setProperty(f.prop, f.orig, f.prio);
      else f.el.style.removeProperty(f.prop);
    });
    gapFixes = [];
  }
  function hasContent(el) {
    return !!((el.textContent || '').trim() || el.querySelector('img, svg, video, canvas, a, button, [role="button"]'));
  }

  // Something to read at (x, y): 'cell' inside a post, 'other' for text, a picture
  // or a button outside posts, false for empty space (an icon alone does not count).
  function contentAt(x, y) {
    var el = document.elementFromPoint(x, y);
    if (!el || el === host) return false;
    if (el.closest('[data-testid="cellInnerDiv"]')) return 'cell';
    if (el.closest('img, button, a, [role="button"], [role="link"]')) return 'other';
    if (!el.childElementCount && (el.textContent || '').trim()) return 'other';
    return false;
  }

  var gapOff = '', gapNote = '';

  // X starts the feed below the full header (avatar row, tabs, live bar) even
  // when parts of it are gone. Move the feed up to sit right under what is left,
  // then make sure nothing covers the first post; if something does, undo it.
  function fixGap() {
    var strip = document.querySelector('[data-xf-tabs]');
    if (strip && strip.closest('article, [data-testid="cellInnerDiv"]')) strip = null;
    var col = document.querySelector('[data-testid="primaryColumn"]');
    var active = strip && col && !col.contains(strip) && state.nav && loggedIn &&
      window.location.pathname === '/home' && !tabsShown && gapOff !== window.location.pathname;
    if (!active) { if (gapFixes.length) restoreGap(); return; }
    if (scrollTopNow() > 4) return;
    var head = null, e, n, i;
    for (e = strip.parentElement, n = 0; e && e !== document.body && n < 8; e = e.parentElement, n++) {
      if (e.style.height) setFix(e, 'height', 'auto');
      var pos = window.getComputedStyle(e).position;
      if (pos === 'fixed' || pos === 'sticky') { head = e; break; }
    }
    head = head || strip.parentElement;
    var navBar = head.matches('[data-testid="TopNavBar"]') ? head : head.querySelector('[data-testid="TopNavBar"]');
    var navBottom = 0;
    if (navBar) {
      navBottom = navBar.getBoundingClientRect().bottom;
    } else {
      var parts = head.querySelectorAll('img, svg, a, button, [role="button"], h1, h2, h3');
      for (i = 0; i < parts.length; i++) {
        if (parts[i].closest('[data-xf-tabs], [data-xf-spacecell]')) continue;
        var pr = parts[i].getBoundingClientRect();
        if (pr.height > 0 && pr.bottom > navBottom) navBottom = pr.bottom;
      }
    }
    // Wait until X's header has been moved below the timer.
    if (!navBottom || navBottom <= barH + 4) return;
    var cells = document.querySelectorAll('[data-testid="cellInnerDiv"]'), firstTop = -1;
    for (i = 0; i < cells.length; i++) {
      var r = cells[i].getBoundingClientRect();
      if (r.height > 0) { firstTop = r.top; break; }
    }
    if (firstTop < 0) return;
    var shift = Math.round(col.getBoundingClientRect().top - navBottom);
    if (Math.abs(shift) <= 3) {
      // In place: now make sure nothing from the header covers the first post.
    if (gapFixes.length) {
        // Only the header can end up over the feed through this; pop-ups do not count.
        var headRoot = head;
        while (headRoot.parentElement && headRoot.parentElement !== document.body && !headRoot.parentElement.contains(col)) {
          headRoot = headRoot.parentElement;
        }
        var w = window.innerWidth, xs = [w * 0.2, w * 0.5, w * 0.8];
        for (var y = firstTop + 6; y < Math.min(firstTop + 160, window.innerHeight - navH - 4); y += 12) {
          for (var k = 0; k < xs.length; k++) {
            var hit = document.elementFromPoint(xs[k], y);
            if (hit && hit !== host && headRoot.contains(hit)) {
              restoreGap();
              gapOff = window.location.pathname;
              gapNote = 'undone: ' + short(hit) + ' covered the first post';
              return;
            }
          }
        }
      }
      return;
    }
    var next = (parseFloat(col.style.getPropertyValue('margin-top')) || 0) - shift;
    if (next > 0 || next < -400) { gapNote = 'shift of ' + shift + 'px left alone'; return; }
    setFix(col, 'margin-top', next + 'px');
    gapNote = 'feed moved up ' + (-next) + 'px';
  }

  // True when p shows nothing outside inner: no text, picture or button of its own.
  function onlyHolds(p, inner) {
    var all = p.querySelectorAll('*');
    for (var i = 0; i < all.length && i < 400; i++) {
      var d = all[i];
      if (inner.contains(d)) continue;
      var visual = d.matches('img, svg, video, canvas, button, a, input, [role="button"], [role="link"], [role="tab"]');
      var text = !d.childElementCount && (d.textContent || '').trim();
      if (!visual && !text) continue;
      var r = d.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) return false;
    }
    return true;
  }

  // The live Spaces bar: pills with a listener count such as "+381" or "+2.6K".
  // A listener count such as "+258" or "+2.6K", alone or at the start of the
  // pill's text ("+258 After Hours with ..."), or a label X gives the pill.
  var CHIP = /^\+\s?\d[\d.,]*[KkMm]?(\s|$)/;
  var LIVE_LABEL = /\b(is hosting|listening|broadcast|live audio)\b|^space\b/i;
  // Also the pill without a count: "@someone is live", "is hosting", "listening".
  var LIVE_TEXT = /\b(is live|is hosting|listening)\b/i;
  function isChip(el) {
    if (el.childElementCount) return false;
    var t = (el.textContent || '').trim();
    return t.length < 140 && (CHIP.test(t) || LIVE_TEXT.test(t));
  }
  function liveCandidates(root) {
    var out = [], els = root.querySelectorAll('span, div[dir], [aria-label]');
    for (var i = 0; i < els.length; i++) {
      var el = els[i];
      var label = el.getAttribute('aria-label');
      if ((label && LIVE_LABEL.test(label) && el.matches('[role="button"], [role="link"], a, button')) || isChip(el)) out.push(el);
    }
    return out;
  }
  function hasChip(el) { return liveCandidates(el).length > 0; }
  function scanLiveBar() {
    if (!state.clean || window.location.pathname !== '/home') return;
    var home = homeTablist();
    var spans = liveCandidates(document.body);
    for (var i = 0; i < spans.length; i++) {
      var sp = spans[i];
      if (sp === host || sp.closest('article, [data-xf-spacecell], [data-testid="tweetText"], [role="tablist"] [role="tab"]')) continue;
      var cur = sp;
      for (var n = 0; n < 14; n++) {
        var p = cur.parentElement;
        if (!p || p === document.body || p === document.documentElement) break;
        if ((home && p.contains(home)) ||
            p.querySelector('article, [data-testid="DashButton_ProfileIcon_Link"], [data-testid="AppTabBar_Home_Link"]')) break;
        var ph = p.getBoundingClientRect().height, ch = cur.getBoundingClientRect().height;
        if (ph > Math.max(ch, 30) + 24) break;
        cur = p;
        var pos = window.getComputedStyle(cur).position;
        if (pos === 'fixed' || pos === 'sticky') break;
      }
      cur.setAttribute('data-xf-spacecell', '');
      // Also the empty slot X keeps for the bar, so it cannot sit over the feed.
      for (n = 0; n < 10; n++) {
        var up = cur.parentElement;
        if (!up || up === document.body || up === document.documentElement) break;
        var upPos = window.getComputedStyle(up).position;
        if (upPos === 'fixed' || upPos === 'sticky' || !onlyHolds(up, cur)) break;
        cur.removeAttribute('data-xf-spacecell');
        up.setAttribute('data-xf-spacecell', '');
        cur = up;
      }
    }
  }

  // Spaces: a Space card in a post becomes a stub; anything else about Spaces goes.
  function scanSpaces() {
    var links = document.querySelectorAll('a[href*="/i/spaces/"]');
    for (var i = 0; i < links.length; i++) {
      var a = links[i];
      if (a.closest('[data-xf-space], [data-xf-spacecell], [data-testid="tweetText"]')) continue;
      if (a.closest('article')) {
        (a.closest('[data-testid="card.wrapper"]') || a).setAttribute('data-xf-space', '');
      } else {
        var cell = a.closest('[data-testid="cellInnerDiv"]');
        if (cell) cell.setAttribute('data-xf-spacecell', '');
      }
    }
  }

  // The layer-based greyscale covers the page only while the timer is shown.
  // Everywhere else (before it mounts, sign-in screens, old browsers) the
  // whole page is filtered instead.
  var layerGrey = false;
  function syncGrey() {
    var useLayer = !!(BACKDROP_OK && greyEl && host && host.isConnected && host.style.display !== 'none');
    flag('data-xf-rootgrey', !useLayer);
    if (useLayer !== layerGrey) {
      layerGrey = useLayer;
      // The app greys the whole view itself until the layer has taken over.
      try { if (NATIVE && typeof NATIVE.setGrey === 'function') NATIVE.setGrey(!useLayer); } catch (e) {}
    }
  }

  // X keeps its theme in a cookie: 2 is "Lights out", true black.
  function ensureBlackTheme() {
    if (!state.blackBg) return;
    try {
      if (/(^|;\s*)night_mode=2(;|$)/.test(document.cookie)) return;
      var base = window.location.hostname.replace(/^(mobile|www)\./, '');
      document.cookie = 'night_mode=2; path=/; domain=.' + base + '; max-age=31536000; secure';
    } catch (e) {}
  }

  function quiet(v) {
    try {
      v.muted = true;
      v.autoplay = false;
      v.preload = 'none';
      if (!v.paused) v.pause();
    } catch (e) {}
  }

  // Climb from the player through wrappers that hold nothing but the video,
  // so the whole media box collapses instead of leaving an empty frame.
  function mediaWrapper(player) {
    var baseText = (player.textContent || '').length;
    var baseCount = player.querySelectorAll(CONTENT_SEL).length + (player.matches(CONTENT_SEL) ? 1 : 0);
    var cur = player;
    for (var n = 0; n < 12; n++) {
      var p = cur.parentElement;
      if (!p || p === document.body || p === document.documentElement) break;
      if (p.tagName === 'ARTICLE' || p.id === 'react-root' || p.id === 'layers') break;
      if (p.getAttribute('data-testid') === 'cellInnerDiv') break;
      if ((p.textContent || '').length !== baseText) break;
      if (p.querySelectorAll(CONTENT_SEL).length + (p.matches(CONTENT_SEL) ? 1 : 0) !== baseCount) break;
      cur = p;
    }
    return cur;
  }

  // X's box for a video that cannot load (as it never can here): "The media
  // could not be played." with a Reload button.
  var MEDIA_ERROR = /media could not be played|could not play this (video|media)|video (is )?unavailable/i;
  function hasVideo(el) { return !!el.querySelector(VIDEO_SEL) || MEDIA_ERROR.test(el.textContent || ''); }

  function scanMediaErrors() {
    var arts = document.querySelectorAll('article');
    for (var i = 0; i < arts.length; i++) {
      var art = arts[i];
      if (!MEDIA_ERROR.test(art.textContent || '')) continue;
      var walker = document.createTreeWalker(art, NodeFilter.SHOW_TEXT, null), node;
      while ((node = walker.nextNode())) {
        if (!MEDIA_ERROR.test(node.nodeValue || '')) continue;
        var el = node.parentElement;
        if (!el || el.closest('[data-xf-video], [data-testid="tweetText"]')) continue;
        // Up to the element that also holds the Reload button, then out to the whole media box.
        var box = el;
        while (box.parentElement && box.parentElement !== art && !box.querySelector('button, [role="button"]')) box = box.parentElement;
        if (box.parentElement === art && !box.querySelector('button, [role="button"]')) box = el;
        mediaWrapper(box).setAttribute('data-xf-video', '');
        markPost(box);
      }
    }
  }

  function scanVideos() {
    try { scanMediaErrors(); } catch (e) {}
    var nodes = document.querySelectorAll(VIDEO_SEL);
    var i, el;
    for (i = 0; i < nodes.length; i++) {
      el = nodes[i];
      if (el.tagName === 'VIDEO') quiet(el);
      if (el.parentElement && el.parentElement.closest(PLAYER_SEL)) continue; // handled via its outer player
      if (el.closest('[data-xf-video]')) {
        markPost(el);
        continue;
      }
      var wrap = mediaWrapper(el);
      if (wrap.tagName !== 'VIDEO') wrap.setAttribute('data-xf-video', '');
      markPost(el);
    }
    // Drop marks whose video has gone away.
    var marked = document.querySelectorAll('[data-xf-video], [data-xf-vpost]');
    for (i = 0; i < marked.length; i++) {
      el = marked[i];
      if (!hasVideo(el)) {
        el.removeAttribute('data-xf-video');
        el.removeAttribute('data-xf-vpost');
      }
    }
  }

  function markPost(el) {
    var post = el.closest('[data-testid="cellInnerDiv"]') || el.closest('article');
    if (post && !post.hasAttribute('data-xf-vpost')) post.setAttribute('data-xf-vpost', '');
  }

  // A promoted post is wrapped in X's ad-tracking element, or carries a bare
  // "Ad" label outside the post's own text and author name.
  function isAd(cell, art) {
    var track = art.closest('[data-testid="placementTracking"]');
    if (track && cell.contains(track)) return true;
    // The "Ad" label: anywhere in the post except its text, links (a name like
    // "Ad" is a link) and the repost line.
    var spans = cell.querySelectorAll('span, div[dir]');
    for (var i = 0; i < spans.length; i++) {
      var s = spans[i];
      if (s.childElementCount) continue;
      var t = (s.textContent || '').trim();
      if (t !== 'Ad' && t !== 'Promoted' && t !== 'Sponsored') continue;
      if (s.closest('[data-testid="tweetText"], [data-testid="socialContext"], a, [role="link"]')) continue;
      return true;
    }
    return false;
  }

  function scanAds() {
    var cells = document.querySelectorAll('[data-testid="cellInnerDiv"]');
    for (var i = 0; i < cells.length; i++) {
      var art = cells[i].querySelector('article');
      if (!art) continue;
      var ad = isAd(cells[i], art);
      if (ad && !art.hasAttribute('data-xf-ad')) art.setAttribute('data-xf-ad', '');
      else if (!ad && art.hasAttribute('data-xf-ad')) art.removeAttribute('data-xf-ad');
    }
  }

  // Stop playback even if a player slips past the CSS.
  ['play', 'playing', 'canplay', 'loadeddata'].forEach(function (type) {
    document.addEventListener(type, function (e) {
      var v = e.target;
      if (v && (v.tagName === 'VIDEO' || v.tagName === 'AUDIO')) quiet(v);
    }, true);
  });
  try {
    var proto = window.HTMLMediaElement && window.HTMLMediaElement.prototype;
    if (proto && typeof proto.play === 'function') {
      var origPlay = proto.play;
      proto.play = function () {
        // No video, and no audio either: the only sound on X is Spaces.
        if (this && (this.tagName === 'VIDEO' || this.tagName === 'AUDIO')) {
          return Promise.reject(new DOMException('Video and audio are turned off by X Focus', 'NotAllowedError'));
        }
        return origPlay.apply(this, arguments);
      };
    }
  } catch (e) {}

  /* ------------------------------------------------------------------ */
  /* Keeping X's own top bar and full-screen sheets below the timer      */
  /* ------------------------------------------------------------------ */

  var barH = 0;

  function setTop(el, px) {
    el.style.setProperty('top', 'calc(' + px + 'px + var(--xf-h, 0px))', 'important');
  }

  function fixTop(el) {
    var orig = el.getAttribute('data-xf-top');
    if (orig !== null) {
      if (el.style.getPropertyValue('top').indexOf('--xf-h') < 0) setTop(el, parseFloat(orig) || 0);
      return;
    }
    var cs = window.getComputedStyle(el);
    var pos = cs.position;
    if (pos !== 'sticky' && pos !== 'fixed') return;
    var t = parseFloat(cs.top);
    if (isNaN(t) || t < -1 || t >= barH) return;
    if (pos === 'fixed') {
      var r = el.getBoundingClientRect();
      if (r.height < 1 || r.top >= barH) return;
    }
    el.setAttribute('data-xf-top', String(t));
    setTop(el, t);
    if (pos === 'fixed') {
      var r2 = el.getBoundingClientRect();
      if (r2.bottom > window.innerHeight + 1) {
        el.style.setProperty('max-height', 'calc(100% - var(--xf-h, 0px))', 'important');
      }
    }
  }

  // Floating buttons that sat on X's bottom bar (compose) move up above ours.
  function fixBottom(el) {
    if (el.hasAttribute('data-xf-bot')) {
      if (el.style.getPropertyValue('bottom').indexOf('--xf-nb') < 0) {
        el.style.setProperty('bottom', 'calc(' + el.getAttribute('data-xf-bot') + 'px + var(--xf-nb, 0px))', 'important');
      }
      return;
    }
    var cs = window.getComputedStyle(el);
    if (cs.position !== 'fixed') return;
    var b = parseFloat(cs.bottom), r = el.getBoundingClientRect();
    if (isNaN(b) || b >= navH || r.width > window.innerWidth * 0.5 || r.height < 1) return;
    el.setAttribute('data-xf-bot', String(b));
    el.style.setProperty('bottom', 'calc(' + b + 'px + var(--xf-nb, 0px))', 'important');
  }

  function adjustBottom() {
    if (navH <= 0 || !document.elementsFromPoint) return;
    var w = window.innerWidth, y = window.innerHeight - navH / 2, seen = new Set();
    for (var x = w * 0.1; x <= w * 0.95; x += w * 0.2) {
      var els;
      try { els = document.elementsFromPoint(x, y); } catch (e) { els = []; }
      for (var k = 0; k < els.length && k < 8; k++) {
        for (var el = els[k]; el && el !== document.body && el !== document.documentElement; el = el.parentElement) {
          if (seen.has(el)) break;
          seen.add(el);
          if (el !== host) fixBottom(el);
        }
      }
    }
  }

  function adjustLayout() {
    try { adjustBottom(); } catch (e) {}
    if (!barH || !document.elementsFromPoint || !host || host.style.display === 'none') return;
    var w = window.innerWidth;
    var xs = [w * 0.1, w * 0.5, w * 0.9];
    var ys = [2, barH / 2, barH + 3, barH + 40];
    var seen = new Set();
    for (var a = 0; a < xs.length; a++) {
      for (var b = 0; b < ys.length; b++) {
        var els;
        try { els = document.elementsFromPoint(xs[a], ys[b]); } catch (e) { els = []; }
        for (var k = 0; k < els.length && k < 8; k++) {
          var el = els[k];
          while (el && el !== document.body && el !== document.documentElement) {
            if (seen.has(el)) break;
            seen.add(el);
            if (el !== host) fixTop(el);
            el = el.parentElement;
          }
        }
      }
    }
  }

  /* ------------------------------------------------------------------ */
  /* Timer bar + overlays                                                */
  /* ------------------------------------------------------------------ */

  var host = null, ui = null, uiStyle = null, uiCssChecked = false;
  var greyEl = null, bar = null, timeEl = null, subEl = null, segsEl = null, colorChip = null, ov = null, ovIn = null;
  var navEl = null, navBtns = [], navH = -1;
  var segFills = [], segKey = '';
  var mode = null, modeArg = null, overlayTick = null;
  var noteText = '', noteUntil = 0;

  function h(tag, attrs, kids) {
    var e = document.createElement(tag), k;
    if (attrs) {
      for (k in attrs) {
        if (k === 'text') e.textContent = attrs[k];
        else if (k === 'class') e.className = attrs[k];
        else if (k.slice(0, 2) === 'on') e.addEventListener(k.slice(2), attrs[k]);
        else e.setAttribute(k, attrs[k]);
      }
    }
    if (kids) for (var i = 0; i < kids.length; i++) if (kids[i]) e.appendChild(kids[i]);
    return e;
  }

  function buildUi() {
    host = document.createElement('div');
    host.setAttribute('data-xfocus', '');
    var hs = host.style;
    hs.setProperty('position', 'fixed', 'important');
    hs.setProperty('top', '0', 'important');
    hs.setProperty('left', '0', 'important');
    hs.setProperty('right', '0', 'important');
    hs.setProperty('z-index', '2147483647', 'important');
    hs.setProperty('display', 'block', 'important');
    hs.setProperty('margin', '0', 'important');
    try { ui = host.attachShadow({ mode: 'open' }); } catch (e) { ui = host; }

    uiStyle = makeStyle(UI_CSS);

    timeEl = h('span', { class: 'time', text: '--:--' });
    subEl = h('span', { class: 'sub', text: '' });
    segsEl = h('div', { class: 'segs' });
    colorChip = h('button', { class: 'chip on', type: 'button', hidden: '', 'aria-label': 'Stop showing colour', onclick: function () { endPeek(); } });
    bar = h('div', { class: 'bar' }, [
      h('div', { class: 'row' }, [
        h('button', { class: 'main', type: 'button', 'aria-label': 'Time left today. Open settings.', onclick: onBarTap }, [
          timeEl,
          h('span', { class: 'meta' }, [h('span', { class: 'lbl', text: 'left today' }), subEl])
        ]),
        colorChip
      ]),
      segsEl
    ]);
    navEl = h('div', { class: 'nav', role: 'navigation', 'aria-label': 'Timelines', hidden: '' });
    navBtns = [0, 1, 2].map(function (i) {
      var label = h('span', { text: '' });
      var b = h('button', { type: 'button', 'aria-label': ['Home', 'Following', 'List'][i] }, [navIcon(i), label]);
      navEl.appendChild(b);
      return { el: b, label: label };
    });
    ovIn = h('div', { class: 'in' });
    ov = h('div', { class: 'ov', hidden: '' }, [ovIn]);

    ui.appendChild(uiStyle);
    if (BACKDROP_OK) {
      greyEl = h('div', { class: 'grey' });
      ui.appendChild(greyEl);
    }
    ui.appendChild(bar);
    ui.appendChild(navEl);
    ui.appendChild(ov);
  }

  // House, two people, and a list: drawn with plain strokes.
  function navIcon(i) {
    var NS = 'http://www.w3.org/2000/svg';
    var svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '2');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    var shapes = [
      [['path', { d: 'M3.5 10.5 12 3.8l8.5 6.7V20a.5.5 0 0 1-.5.5h-5.2v-6.3H9.2v6.3H4a.5.5 0 0 1-.5-.5z' }]],
      [['circle', { cx: '9', cy: '8', r: '3.3' }], ['path', { d: 'M2.8 20c.4-3.6 3-5.8 6.2-5.8s5.8 2.2 6.2 5.8' }],
        ['path', { d: 'M15.4 4.9a3.1 3.1 0 0 1 0 6' }], ['path', { d: 'M17.6 14.4c2 .7 3.3 2.7 3.6 5.6' }]],
      [['path', { d: 'M9 6h11.5M9 12h11.5M9 18h11.5' }], ['circle', { cx: '4.3', cy: '6', r: '1.2', fill: 'currentColor', stroke: 'none' }],
        ['circle', { cx: '4.3', cy: '12', r: '1.2', fill: 'currentColor', stroke: 'none' }],
        ['circle', { cx: '4.3', cy: '18', r: '1.2', fill: 'currentColor', stroke: 'none' }]]
    ][i];
    shapes.forEach(function (sh) {
      var el = document.createElementNS(NS, sh[0]);
      for (var k in sh[1]) el.setAttribute(k, sh[1][k]);
      svg.appendChild(el);
    });
    return svg;
  }

  function renderNav() {
    var show = !!(state.nav && loggedIn && host && host.style.display !== 'none');
    navEl.hidden = !show;
    if (show) {
      var names = ['Home', 'Following', state.listName || 'List'], on = activeTab();
      for (var i = 0; i < navBtns.length; i++) {
        if (navBtns[i].label.textContent !== names[i]) navBtns[i].label.textContent = names[i];
        navBtns[i].el.classList.toggle('on', i === on);
        if (i === on) navBtns[i].el.setAttribute('aria-current', 'page');
        else navBtns[i].el.removeAttribute('aria-current');
      }
    }
    var hgt = show ? navEl.offsetHeight : 0;
    if (hgt !== navH) {
      navH = hgt;
      document.documentElement.style.setProperty('--xf-nb', hgt + 'px');
    }
  }

  function ensureMounted() {
    ensurePageStyle();
    if (!document.body) return false;
    if (!host) buildUi();
    if (!host.isConnected) document.documentElement.appendChild(host);
    if (!uiCssChecked) {
      uiCssChecked = true;
      if (!cssApplied(uiStyle)) adopt(ui.adoptedStyleSheets ? ui : document, UI_CSS);
    }
    return true;
  }

  function setBarVisible(on) {
    host.style.setProperty('display', on ? 'block' : 'none', 'important');
    var hgt = on ? bar.offsetHeight : 0;
    if (hgt !== barH || !on) {
      barH = hgt;
      document.documentElement.style.setProperty('--xf-h', barH + 'px');
    }
    syncGrey();
  }

  function fmt(sec) {
    sec = Math.max(0, Math.ceil(sec));
    var hh = Math.floor(sec / 3600), mm = Math.floor((sec % 3600) / 60), ss = sec % 60;
    function p(n) { return (n < 10 ? '0' : '') + n; }
    return (hh ? hh + ':' : '') + p(mm) + ':' + p(ss);
  }

  function note(text) {
    noteText = text;
    noteUntil = Date.now() + 3500;
    if (subEl) subEl.textContent = text;
  }

  function render() {
    renderNav();
    colorChip.hidden = !peek;
    if (peek) colorChip.textContent = 'Colour ' + fmt(colorLeftSec()) + ' ×';

    if (!state.limitMin) {
      timeEl.textContent = '--:--';
      subEl.textContent = 'set a daily limit';
      return;
    }
    var budget = budgetSec(), rem = remainingSec(), used = Math.min(state.usedSec, budget);
    timeEl.textContent = fmt(rem);
    subEl.textContent = Date.now() < noteUntil ? noteText
      : Math.floor(used / 60) + ' of ' + Math.round(budget / 60) + ' min used';
    bar.style.setProperty('--zone', ZONES[zoneAt(used)]);

    // One block per 10 minutes; a shorter last block is drawn narrower.
    var n = Math.max(1, Math.ceil(budget / BLOCK));
    var key = budget + '/' + state.limitMin;
    if (segKey !== key) {
      segKey = key;
      while (segsEl.firstChild) segsEl.removeChild(segsEl.firstChild);
      segFills = [];
      for (var i = 0; i < n; i++) {
        var from = i * BLOCK, to = Math.min(budget, from + BLOCK);
        var fill = document.createElement('b');
        fill.style.background = blockPaint(from, to);
        var seg = h('i', { class: 'seg' }, [fill]);
        seg.style.flexGrow = String(Math.max(1, to - from));
        segsEl.appendChild(seg);
        segFills.push({ el: fill, from: from, len: Math.max(1, to - from) });
      }
    }
    for (var j = 0; j < segFills.length; j++) {
      var f = segFills[j];
      var spent = Math.min(1, Math.max(0, (state.usedSec - f.from) / f.len));
      var clip = 'inset(0 0 0 ' + (spent * 100).toFixed(1) + '%)';
      f.el.style.clipPath = clip;
      f.el.style.webkitClipPath = clip;
    }
    bar.classList.toggle('low', rem > 0 && rem <= STEP);
  }

  function flashBar() {
    bar.classList.remove('flash');
    void bar.offsetWidth;
    bar.classList.add('flash');
    setTimeout(function () { bar.classList.remove('flash'); }, 2800);
    try { if (navigator.vibrate) navigator.vibrate([180, 90, 180]); } catch (e) {}
  }

  function show(m, arg) {
    if (mode === m && modeArg === arg) return;
    mode = m;
    modeArg = arg;
    overlayTick = null;
    while (ovIn.firstChild) ovIn.removeChild(ovIn.firstChild);
    if (!m) { ov.hidden = true; return; }
    endPeek();
    var kids = m === 'setup' ? buildSetup()
      : m === 'gate' ? buildGate()
      : m === 'week' ? buildWeek()
      : m === 'insights' ? buildInsightsScreen()
      : m === 'experiment' ? buildExperiment()
      : m === 'checkpoint' ? buildCheckpoint(arg)
      : m === 'lock' ? buildLock()
      : m === 'settings' ? buildSettings()
      : buildBye();
    for (var i = 0; i < kids.length; i++) if (kids[i]) ovIn.appendChild(kids[i]);
    ov.hidden = false;
    ov.scrollTop = 0;
  }

  function onBarTap() {
    if (!loaded || mode) return;
    if (!state.limitMin) return;
    show('settings');
  }

  // A 5-to-90-minute slider in 5-minute steps. onChange gets the new value.
  function limitSlider(value, onChange) {
    var val = h('div', { class: 'val', text: value + ' min' });
    var input = h('input', {
      class: 'slider', type: 'range', id: 'xf-limit', min: String(MIN_LIMIT), max: String(MAX_LIMIT),
      step: String(LIMIT_STEP), 'aria-label': 'Minutes of X per day'
    });
    input.value = String(value);
    input.addEventListener('input', function () {
      var v = Math.min(MAX_LIMIT, Math.max(MIN_LIMIT, Math.round(Number(input.value) / LIMIT_STEP) * LIMIT_STEP));
      val.textContent = v + ' min';
      onChange(v);
    });
    var ends = h('div', { class: 'ends' }, [h('span', { text: MIN_LIMIT + ' min' }), h('span', { text: MAX_LIMIT + ' min' })]);
    return [val, input, ends];
  }

  function buildSetup() {
    var draft = DEFAULT_LIMIT;
    return [h('div', { class: 'cap', text: 'Minutes of X per day' })]
      .concat(limitSlider(draft, function (v) { draft = v; }))
      .concat([
        h('button', {
          class: 'btn', type: 'button', text: 'Start',
          onclick: function () {
            state.limitMin = draft;
            state.pendingLimitMin = 0;
            state.pendingFrom = '';
            save();
            show(null);
            render();
          }
        }),
        h('p', { class: 'note', text: 'The clock runs only while X is on screen. You can lower the limit any time; raising it only takes effect the next day.' })
      ]);
  }

  // Shown for a few seconds every time X is opened.
  function buildGate() {
    var endAt = Date.now() + GATE_WAIT * 1000;
    var big = h('div', { class: 'big', text: String(GATE_WAIT) });
    big.style.color = ZONES[zoneAt(Math.min(state.usedSec, budgetSec()))];
    overlayTick = function () {
      var s = Math.ceil((endAt - Date.now()) / 1000);
      if (s <= 0) { show(null); return; }
      big.textContent = String(s);
    };
    return [
      big,
      h('div', { class: 'cap', text: 'Opening X' }),
      h('p', { class: 'txt', text: Math.ceil(remainingSec() / 60) + ' min left today. What are you here for?' }),
      h('button', { class: 'btn ghost', type: 'button', text: 'Not now', onclick: function () { bump('notNow'); show('bye'); } })
    ];
  }

  // Seven bars, one per day, plus the totals. Days with extra time taken are red.
  function weekView(days) {
    var max = 1, total = 0, extra = 0, i;
    for (i = 0; i < days.length; i++) { max = Math.max(max, days[i].u); total += days[i].u; extra += days[i].x; }
    var chart = h('div', { class: 'week', role: 'img', 'aria-label': 'Minutes of X per day' });
    for (i = 0; i < days.length; i++) {
      var barEl = document.createElement('i');
      barEl.style.height = Math.max(2, Math.round(days[i].u / max * 64)) + 'px';
      chart.appendChild(h('div', { class: 'day' + (days[i].x ? ' x' : '') }, [
        h('span', { text: String(Math.round(days[i].u / 60)) }), barEl, h('span', { text: days[i].letter })
      ]));
    }
    var mins = Math.round(total / 60);
    return [chart, h('p', { class: 'note', text: mins + ' min in 7 days \u00b7 ' + Math.round(mins / 7) +
      ' a day \u00b7 extra time taken ' + extra + '\u00d7' })];
  }

  function buildWeek() {
    var best = buildInsights().filter(function (x) { return ['trend', 'feeds', 'peak', 'late', 'checkins', 'limit'].indexOf(x.id) >= 0; })
      .sort(function (a, b) { return b.score - a.score; })[0];
    return [h('div', { class: 'cap', text: 'Your week on X' })]
      .concat(weekView(lastDays(7, false)))
      .concat(best ? [insightCard(best, 'Pattern of the week')] : [])
      .concat([h('button', {
        class: 'btn', type: 'button', text: 'OK',
        onclick: function () { state.weekSeen = state.day; save(); show(null); }
      })]);
  }

  function buildCheckpoint(cp) {
    var trial = checkinTrial(cp), arm = armById(trial.arm);
    var ins = arm.tone ? pickInsight(arm.tone) : null;
    if (ins && !trial.id) { trial.id = ins.id; saveStats(); }
    var gone = Math.round(cp * STEP / 60);
    var left = Math.ceil(remainingSec() / 60);
    var readyAt = Date.now() + CHECK_WAIT * 1000;
    var go = h('button', { class: 'btn ghost', type: 'button', disabled: '' });
    function upd() {
      var s = Math.ceil((readyAt - Date.now()) / 1000);
      if (s > 0) { go.disabled = true; go.textContent = 'Keep going in ' + s + 's'; }
      else { go.disabled = false; go.textContent = 'Keep going'; }
    }
    go.addEventListener('click', function () {
      if (go.disabled) return;
      state.ackCp = Math.max(state.ackCp, cp);
      answerTrial(trial, 'go');
      bump('ci', 'go');
      save();
      show(null);
    });
    overlayTick = upd;
    upd();
    flashBar();
    var big = h('div', { class: 'big mid', text: String(gone) });
    big.style.color = ZONES[zoneAt(Math.min(state.usedSec, budgetSec()))];
    return [
      big,
      h('div', { class: 'cap', text: 'minutes gone' }),
      h('p', { class: 'txt', text: left + ' min left today. Is this still useful, or just scrolling?' }),
      ins ? insightCard(ins) : null,
      todayLine(),
      h('button', { class: 'btn', type: 'button', text: 'I’m done', onclick: function () { answerTrial(trial, 'done'); bump('ci', 'done'); save(); show('bye'); } }),
      go,
      h('p', { class: 'note', text: 'Your clock is paused while this screen is up.' })
    ];
  }

  function buildLock() {
    var wait = Math.min(30 * (state.extCount + 1), 120);
    var readyAt = 0;
    var more = h('button', { class: 'btn ghost', type: 'button', text: 'I need 5 more minutes' });
    function upd() {
      if (!readyAt) return;
      var s = Math.ceil((readyAt - Date.now()) / 1000);
      if (s > 0) { more.disabled = true; more.textContent = 'Wait ' + s + 's'; }
      else { more.disabled = false; more.textContent = 'Take 5 more minutes'; }
    }
    more.addEventListener('click', function () {
      if (more.disabled) return;
      if (!readyAt) { readyAt = Date.now() + wait * 1000; upd(); return; }
      if (Date.now() < readyAt) return;
      state.extraSec = Math.max(state.extraSec, state.usedSec - state.limitMin * 60) + STEP;
      state.extCount += 1;
      state.ackCp = Math.floor(state.usedSec / STEP);
      sday(state.day).ext.push(Math.floor(nowMin()));
      saveStats();
      save();
      show(null);
      render();
    });
    overlayTick = upd;
    flashBar();
    var cap = h('div', { class: 'cap', text: 'Time’s up' });
    cap.style.color = ZONES[2];
    return [
      cap,
      h('p', { class: 'txt', text: 'You have used your ' + state.limitMin + ' minutes of X for today. It opens again tomorrow.' }),
      insightCard(pickInsight()),
      more,
      h('p', { class: 'note', text: state.extCount
        ? 'Extra time taken today: ' + state.extCount + ' × 5 min. The wait gets longer each time.'
        : 'Taking extra time means sitting through a ' + wait + '-second wait first.' })
    ];
  }

  function checkRow(id, label, checked) {
    var box = h('input', { type: 'checkbox', id: id });
    box.checked = !!checked;
    return { box: box, row: h('label', { class: 'check', for: id }, [box, h('span', { text: label })]) };
  }

  // One line per element: what it is, where it is, and anything layout-related.
  function describe(el) {
    var cs = window.getComputedStyle(el), r = el.getBoundingClientRect(), out = [el.tagName.toLowerCase()];
    function add(k, v) { if (v) out.push(k + '=' + String(v).replace(/\s+/g, ' ').slice(0, 40)); }
    add('t', el.getAttribute('data-testid'));
    add('role', el.getAttribute('role'));
    add('aria', el.getAttribute('aria-label'));
    add('sel', el.getAttribute('aria-selected'));
    add('href', el.getAttribute('href'));
    if (cs.position !== 'static' && cs.position !== 'relative') add('pos', cs.position + ' t' + cs.top + ' b' + cs.bottom);
    out.push('y' + Math.round(r.top) + ' h' + Math.round(r.height) + ' w' + Math.round(r.width));
    add('sh', el.style.height);
    add('tf', el.style.transform);
    if (cs.paddingTop !== '0px') add('pt', cs.paddingTop);
    if (cs.overflowX === 'auto' || cs.overflowX === 'scroll') add('ox', cs.overflowX + ' sw' + el.scrollWidth);
    for (var i = 0; i < el.attributes.length; i++) {
      var a = el.attributes[i].name;
      if (a.indexOf('data-xf-') === 0) add('xf', a.slice(8));
    }
    if (!el.childElementCount) add('txt', (el.textContent || '').trim());
    return out.join(' ');
  }

  function pageReport() {
    var L = [], n, e, i;
    L.push('X Focus ' + VERSION + ' path=' + window.location.pathname + ' scrollY=' + Math.round(window.scrollY) +
      ' view=' + window.innerWidth + 'x' + window.innerHeight + ' bar=' + barH + ' nav=' + navH +
      ' app=' + !!NATIVE + ' gapFixes=' + gapFixes.length);
    L.push('last tab press: ' + (lastTabTry || 'none') + ' | real taps: ' + canNativeTap() +
      ' | button touches ' + navTouches + ', clicks ' + navClicks + ' | tabs ' + homeTabs().length +
      ' | scroller ' + short(feedScroller()) + ' top=' + Math.round(scrollTopNow()) +
      ' | tablists ' + document.querySelectorAll('[role="tablist"]').length + ', in posts ' +
      document.querySelectorAll('article [role="tablist"], [data-testid="cellInnerDiv"] [role="tablist"]').length);
    L.push('== what the three buttons did');
    navLog.forEach(function (m) { L.push(m); });
    L.push('== what is under each button');
    navBtns.forEach(function (b, i) {
      var pt = pointOf(b.el);
      L.push(i + ': ' + (pt ? (document.elementsFromPoint(pt.x, pt.y) || []).slice(0, 4).map(short).join(' > ') : 'not on screen'));
    });
    var list = homeTablist();
    L.push('== tab strip and its parents');
    for (e = list, n = 0; e && e !== document.documentElement && n < 16; e = e.parentElement, n++) L.push(describe(e));
    L.push('gap: ' + (gapNote || 'none') + (gapOff ? ' (off here)' : ''));
    L.push('== header');
    var hdr = null;
    for (e = list; e && e !== document.body; e = e.parentElement) {
      var hp = window.getComputedStyle(e).position;
      if (hp === 'fixed' || hp === 'sticky') hdr = e;
    }
    if (hdr) {
      var hc = 0;
      (function walk(el, d) {
        if (hc++ > 120) return;
        L.push(new Array(d + 1).join(' ') + describe(el));
        if (el === list || el.tagName === 'svg') return;
        for (var c = el.firstElementChild; c; c = c.nextElementSibling) walk(c, d + 1);
      })(hdr, 0);
      L.push('== from the header down to the first post');
      var hb = Math.round(hdr.getBoundingClientRect().bottom), prev = '';
      for (var yy = Math.max(0, hb - 60); yy < hb + 260; yy += 6) {
        var line = (document.elementsFromPoint(window.innerWidth / 2, yy) || []).slice(0, 3).map(short).join(' > ');
        if (line !== prev) L.push('y' + yy + ': ' + line);
        prev = line;
      }
    } else {
      L.push('(no fixed or sticky header found)');
    }
    L.push('== inside the first two tabs');
    var tabs = homeTabs();
    for (i = 0; i < tabs.length && i < 2; i++) {
      (function walk(el, d) {
        if (L.length > 400) return;
        L.push(new Array(d + 1).join(' ') + describe(el));
        for (var c = el.firstElementChild; c; c = c.nextElementSibling) walk(c, d + 1);
      })(tabs[i], 0);
    }
    L.push('== top of the page');
    var col = document.querySelector('[data-testid="primaryColumn"]') || document.body, count = 0;
    (function walk(el, d) {
      if (count > 120) return;
      var r = el.getBoundingClientRect();
      if (el !== col && (r.top > 520 || (r.bottom < -40 && r.height > 0))) return;
      count++;
      L.push(new Array(d + 1).join(' ') + describe(el));
      if (el.tagName === 'ARTICLE' || el.tagName === 'svg') return;
      for (var c = el.firstElementChild; c; c = c.nextElementSibling) walk(c, d + 1);
    })(col, 0);
    L.push('== live bar candidates');
    liveCandidates(document.body).slice(0, 6).forEach(function (el) {
      if (el.closest('article')) return;
      for (var e2 = el, n2 = 0; e2 && e2 !== document.body && n2 < 12; e2 = e2.parentElement, n2++) L.push(new Array(n2 + 1).join(' ') + describe(e2));
      L.push('--');
    });
    L.push('== posts on screen');
    var shown = 0;
    [].slice.call(document.querySelectorAll('article')).forEach(function (art) {
      var r = art.getBoundingClientRect();
      if (shown >= 3 || r.bottom < barH || r.top > window.innerHeight) return;
      shown++;
      var lines = 0;
      (function walk(el, dd) {
        if (lines++ > 140) return;
        L.push(new Array(dd + 1).join(' ') + describe(el));
        if (el.tagName === 'svg') return;
        for (var c = el.firstElementChild; c; c = c.nextElementSibling) walk(c, dd + 1);
      })(art.closest('[data-testid="cellInnerDiv"]') || art, 0);
      L.push('--');
    });
    L.push('== fixed things near the bottom');
    if (document.elementsFromPoint) {
      var seen = new Set();
      [0.15, 0.5, 0.85].forEach(function (fx) {
        [40, 100, 160].forEach(function (dy) {
          document.elementsFromPoint(window.innerWidth * fx, window.innerHeight - dy).forEach(function (el) {
            for (; el && el !== document.body; el = el.parentElement) {
              if (seen.has(el)) return;
              seen.add(el);
              if (window.getComputedStyle(el).position === 'fixed') L.push(describe(el));
            }
          });
        });
      });
    }
    return L.join('\n');
  }

  // A button that copies text for pasting into the chat, with a fallback
  // when the clipboard is refused: the text is shown selected below it.
  function copyButton(label, label2, makeText) {
    var b = h('button', { class: 'btn ghost', type: 'button', text: label });
    b.addEventListener('click', function () {
      var text = makeText();
      var box = b.nextSibling && b.nextSibling.className === 'dump' ? b.nextSibling : h('textarea', { class: 'dump', readonly: '', 'aria-label': label2 });
      box.value = text;
      if (!box.parentNode) b.parentNode.insertBefore(box, b.nextSibling);
      function done(ok) {
        b.textContent = ok ? 'Copied. Paste it into the chat' : 'Select the text below and copy it';
      }
      function fallback() {
        var ok = false;
        try { box.focus(); box.select(); ok = document.execCommand('copy'); } catch (e) {}
        done(ok);
      }
      try {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(text).then(function () { done(true); }, fallback);
          return;
        }
      } catch (e) {}
      fallback();
    });
    return b;
  }

  function reportButton() {
    return copyButton('Copy page details for Claude', 'Page details', pageReport);
  }

  // Everything the analytics and the experiment have recorded: numbers only,
  // no posts or names apart from the pinned list's.
  function dataExport() {
    try { saveStats(); } catch (e) {}
    var out = { kind: 'x-focus-data', v: 1, version: VERSION, exported: new Date().toString(),
      tzOffsetMin: new Date().getTimezoneOffset(), state: normalize(state),
      stats: { days: stats.days, exp: stats.exp || null } };
    return 'X Focus data for Claude\n' + JSON.stringify(out);
  }

  function dataButton() {
    return copyButton('Copy my data for Claude', 'Usage data', dataExport);
  }

  // In the app: fetch the newest script now instead of waiting for the daily check.
  // If there is one, the app reloads X with it; otherwise this button reports back.
  function updateButton() {
    if (!NATIVE || typeof NATIVE.checkUpdate !== 'function') return null;
    var b = h('button', { class: 'btn ghost', type: 'button', text: 'Check for updates' });
    b.addEventListener('click', function () {
      if (b.disabled) return;
      b.disabled = true;
      b.textContent = 'Checking…';
      try { NATIVE.checkUpdate(); } catch (e) {}
      setTimeout(function () { b.textContent = 'No newer version (v' + VERSION + ')'; }, 8000);
    });
    return b;
  }

  // Search, Notifications and Chat, opened through X's own (hidden) links.
  function goRow() {
    var row = h('div', { class: 'go' });
    GO_TO.forEach(function (d) {
      var label = d.label, link = document.querySelector('[data-testid="' + d.testid + '"]');
      var unread = link && /(\d+\+?)\s+unread/i.exec(link.getAttribute('aria-label') || '');
      if (unread) label += ' (' + unread[1] + ')';
      row.appendChild(h('button', {
        class: 'btn', type: 'button', text: label,
        onclick: function () {
          show(null);
          var l = document.querySelector('[data-testid="' + d.testid + '"]');
          if (l) l.click();
          else window.location.assign(d.path);
        }
      }));
    });
    return row;
  }

  function buildSettings() {
    var draft = state.pendingLimitMin || state.limitMin;
    var colorDraft = state.colorMin;
    var effect = h('p', { class: 'note', text: '' });
    function upd() {
      effect.textContent = draft > state.limitMin
        ? 'Today stays at ' + state.limitMin + ' min. ' + draft + ' min starts tomorrow.'
        : draft < state.limitMin
          ? 'Drops to ' + draft + ' min right away.'
          : 'Lowering applies right away. Raising applies from tomorrow.';
    }
    upd();

    var opts = h('div', { class: 'opts', role: 'group', 'aria-label': 'Colour time per day' });
    var optBtns = COLOR_CHOICES.map(function (min) {
      var b = h('button', {
        class: 'btn', type: 'button', text: min ? min + ' min' : 'Off',
        onclick: function () { colorDraft = min; paint(); }
      });
      opts.appendChild(b);
      return b;
    });
    function paint() {
      optBtns.forEach(function (b, i) {
        var on = COLOR_CHOICES[i] === colorDraft;
        b.classList.toggle('sel', on);
        b.setAttribute('aria-pressed', on ? 'true' : 'false');
      });
    }
    paint();

    var ads = checkRow('xf-hideads', 'Hide ads', state.hideAds);
    var clean = checkRow('xf-clean', 'Hide Spaces, Grok and upsells', state.clean);
    var navBox = checkRow('xf-nav', 'Three buttons at the bottom instead of X\u2019s bar', state.nav);
    var black = checkRow('xf-black', 'True black background', state.blackBg);
    var posts = checkRow('xf-hideposts', 'Hide the whole post when it contains a video', state.hidePosts);

    return [goRow(), h('div', { class: 'cap small', text: 'Daily limit' })]
      .concat(limitSlider(draft, function (v) { draft = v; upd(); }))
      .concat([
        effect,
        h('div', { class: 'cap small', text: 'Colour per day' }),
        opts,
        h('p', { class: 'note', text: BACKDROP_OK
          ? 'Hold a finger on a picture to see that post in colour. Used today: ' +
            Math.floor(state.colorUsedSec / 60) + ' of ' + state.colorMin + ' min.'
          : 'This browser cannot show single posts in colour.' }),
        h('div', { class: 'checks' }, [ads.row, navBox.row, clean.row, black.row, posts.row]),
        h('div', { class: 'cap small', text: 'Last 7 days' })
      ])
      .concat(weekView(lastDays(7, true)))
      .concat([
        h('p', { class: 'note', text: 'Used today: ' + Math.floor(state.usedSec / 60) + ' min' +
          (state.extCount ? ' · extra time taken ' + state.extCount + '×' : '') + ' · v' + VERSION }),
        h('button', { class: 'btn ghost', type: 'button', text: 'Your stats and patterns', onclick: function () { show('insights'); } }),
        h('button', { class: 'btn ghost', type: 'button', text: 'Experiment: what works best', onclick: function () { show('experiment'); } }),
        dataButton(),
        reportButton(),
        updateButton(),
        h('button', {
          class: 'btn', type: 'button', text: 'Done',
          onclick: function () {
            if (draft > state.limitMin) {
              state.pendingLimitMin = draft;
              state.pendingFrom = tomorrowKey();
            } else {
              state.limitMin = draft;
              state.pendingLimitMin = 0;
              state.pendingFrom = '';
            }
            state.colorMin = colorDraft;
            state.hideAds = !!ads.box.checked;
            state.clean = !!clean.box.checked;
            state.blackBg = !!black.box.checked;
            state.nav = !!navBox.box.checked;
            state.hidePosts = !!posts.box.checked;
            applyFlags();
            ensureBlackTheme();
            save();
            show(null);
            render();
          }
        })
      ]);
  }

  function buildBye() {
    setTimeout(function () {
      if (mode !== 'bye') return;
      if (NATIVE && typeof NATIVE.close === 'function') {
        try { NATIVE.close(); } catch (e0) {}
        show(null);
        return;
      }
      try { window.close(); } catch (e) {}
      try { window.location.replace('about:blank'); } catch (e2) {}
    }, 900);
    return [
      h('div', { class: 'cap', text: 'Closed' }),
      h('p', { class: 'txt', text: 'Good call. ' + Math.ceil(remainingSec() / 60) + ' min saved for later today.' }),
      h('p', { class: 'note', text: 'You can close this tab now.' }),
      h('button', { class: 'btn ghost', type: 'button', text: 'Back to X', onclick: function () { show(null); } })
    ];
  }

  /* ------------------------------------------------------------------ */
  /* Colour: hold a picture to see its post in colour                    */
  /* ------------------------------------------------------------------ */

  var peek = null;                 // { el: the post, or null for the photo viewer }
  var press = null, pressFiredAt = 0, swallowClick = false;

  function isPhotoPath() { return /\/(photo|media)\/\d+/.test(window.location.pathname || ''); }

  function setHole(rect) {
    if (!greyEl) return;
    if (rect === 'all') { greyEl.style.display = 'none'; return; }
    greyEl.style.display = '';
    if (!rect) { greyEl.style.clipPath = ''; greyEl.style.webkitClipPath = ''; return; }
    var l = Math.round(rect.left), t = Math.round(rect.top), r = Math.round(rect.right), b = Math.round(rect.bottom);
    var path = 'polygon(evenodd, 0 0, 100% 0, 100% 100%, 0 100%, 0 0, ' +
      l + 'px ' + t + 'px, ' + r + 'px ' + t + 'px, ' + r + 'px ' + b + 'px, ' + l + 'px ' + b + 'px, ' + l + 'px ' + t + 'px)';
    greyEl.style.clipPath = path;
    greyEl.style.webkitClipPath = path;
  }

  function startPeek(el) {
    peek = { el: el };
    bump('peek');
    try { if (navigator.vibrate) navigator.vibrate(30); } catch (e) {}
    updatePeek();
    render();
    var raf = window.requestAnimationFrame || function (f) { return setTimeout(f, 32); };
    (function loop() {
      if (!peek) return;
      updatePeek();
      raf(loop);
    })();
  }

  function endPeek() {
    if (!peek) return;
    peek = null;
    setHole(null);
    save();
    if (bar) render();
  }

  // Keeps the colour window on the post as it scrolls; ends when it leaves.
  function updatePeek() {
    if (!peek) return;
    if (isPhotoPath()) { setHole('all'); return; }
    var el = peek.el;
    if (!el || !el.isConnected) { endPeek(); return; }
    var r = el.getBoundingClientRect();
    if (r.height < 1 || r.bottom <= barH || r.top >= window.innerHeight) { endPeek(); return; }
    setHole(r);
  }

  function firePress(target) {
    if (Date.now() - pressFiredAt < 900) return true;
    if (!target || !target.closest || !loaded || mode || !state.limitMin || !greyEl || !layerGrey) return false;
    var onPhoto = isPhotoPath();
    var art = target.closest('article');
    if (art ? !target.closest(PICTURE_SEL) : !onPhoto) return false;
    pressFiredAt = Date.now();
    swallowClick = true;
    if (peek && (peek.el === art || (!art && onPhoto))) { endPeek(); return true; }
    if (!state.colorMin) { note('Colour is off in settings'); return true; }
    if (colorLeftSec() <= 0) { note('No colour time left today'); return true; }
    startPeek(art || null);
    return true;
  }

  function cancelPress() {
    if (press) { clearTimeout(press.timer); press = null; }
  }

  function listenForPress() {
    document.addEventListener('pointerdown', function (e) {
      swallowClick = false;
      cancelPress();
      if (e.isPrimary === false || (e.pointerType === 'mouse' && e.button !== 0)) return;
      if (e.target === host) return;
      var target = e.target;
      press = { x: e.clientX, y: e.clientY, timer: setTimeout(function () { press = null; firePress(target); }, 520) };
    }, true);
    document.addEventListener('pointermove', function (e) {
      if (press && (Math.abs(e.clientX - press.x) > 10 || Math.abs(e.clientY - press.y) > 10)) cancelPress();
    }, true);
    document.addEventListener('pointerup', cancelPress, true);
    document.addEventListener('pointercancel', cancelPress, true);
    // Phones report a long press as a context-menu request; use it as the
    // signal and keep the browser's own menu out of the way.
    document.addEventListener('contextmenu', function (e) {
      if (e.target === host) return;
      cancelPress();
      if (firePress(e.target)) e.preventDefault();
    }, true);
    // Lifting the finger after a long press must not open the post.
    document.addEventListener('click', function (e) {
      if (e.target === host) { swallowClick = false; return; }
      if (swallowClick) {
        swallowClick = false;
        e.preventDefault();
        e.stopPropagation();
      }
    }, true);
  }

  /* ------------------------------------------------------------------ */
  /* Main loop                                                           */
  /* ------------------------------------------------------------------ */

  var lastTick = Date.now();
  var wantGate = true, hiddenAt = 0;

  // Sign-in and sign-out screens stay untouched and unmetered.
  function isAuthPath() {
    var p = window.location.pathname || '';
    return /^\/(i\/flow|login|logout|account\/access|i\/oauth2?)(\/|$)/.test(p);
  }

  function tick() {
    var now = Date.now();
    var dt = (now - lastTick) / 1000;
    lastTick = now;

    if (!ensureMounted() || !loaded) return;

    if (rollover() && (mode === 'lock' || mode === 'checkpoint')) show(null);
    applyFlags();

    if (state.clean && /^\/i\/(spaces|broadcasts)(\/|$)/.test(window.location.pathname)) {
      window.location.replace('/home');
      return;
    }
    tryPendingTab();

    var auth = isAuthPath();
    setBarVisible(!auth);
    if (auth) {
      endPeek();
      if (mode) show(null);
      return;
    }

    if (!state.limitMin) {
      wantGate = false; // first run: straight into X once the limit is chosen
      render();
      show('setup');
      return;
    }

    var visible = document.visibilityState === 'visible';
    var step = Math.min(Math.max(dt, 0), 2);
    var locked = state.usedSec >= budgetSec();
    if (wantGate) {
      wantGate = false;
      try { var od = sday(state.day); od.appOpens = (od.appOpens || 0) + 1; saveStats(); } catch (e) {}
      if (!locked && (!mode || mode === 'settings')) show('gate', Date.now());
    }
    // Only time spent in X itself (or its settings) uses the day's minutes;
    // the opening, check-in, summary and goodbye screens do not.
    if (!locked && visible && (!mode || mode === 'settings')) {
      state.usedSec = Math.min(state.usedSec + step, budgetSec());
      try { track(step); } catch (e) {}
      dirty++;
      locked = state.usedSec >= budgetSec();
    }
    if (peek && visible) {
      state.colorUsedSec += step;
      dirty++;
      if (colorLeftSec() <= 0) {
        endPeek();
        note('Colour time is used up for today');
      }
    }

    var cp = Math.floor(state.usedSec / STEP);
    if (locked) {
      if (mode !== 'lock') {
        var ld = sday(state.day);
        if (ld.lock < 0) { ld.lock = Math.floor(nowMin()); saveStats(); }
        resolvePending(false);
        save();
        show('lock');
      }
    } else {
      if (mode === 'lock') show(null);
      if (!mode) {
        if (weekDue()) show('week');
        else if (cp > state.ackCp) show('checkpoint', cp);
      }
    }

    render();
    if (dirty >= 5) save();
  }

  var scanTimer = 0;
  function scheduleScan() {
    if (scanTimer) return;
    scanTimer = setTimeout(function () {
      scanTimer = 0;
      try { scanVideos(); } catch (e) {}
      try { scanAds(); } catch (e1) {}
      try { scanSeen(); } catch (e10) {}
      try { scanSpaces(); } catch (e3) {}
      try { scanTabs(); } catch (e4) {}
      try { scanCarousels(); } catch (e7) {}
      try { scanLiveBar(); } catch (e9) {}
      try { applyFlags(); tryPendingTab(); } catch (e5) {}
      try { if (bar && loaded) renderNav(); } catch (e6) {}
      try { adjustLayout(); } catch (e2) {}
      try { fixGap(); } catch (e8) {}
    }, 200);
  }

  function start() {
    flag('data-xf-rootgrey', true);
    ensurePageStyle();
    applyFlags();
    try {
      new MutationObserver(scheduleScan).observe(document.documentElement, { childList: true, subtree: true });
    } catch (e) {}
    window.addEventListener('scroll', scheduleScan, { passive: true, capture: true });
    window.addEventListener('resize', scheduleScan, { passive: true });
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'visible') {
        lastTick = Date.now();
        if (hiddenAt && Date.now() - hiddenAt >= REOPEN_AFTER) wantGate = true;
        hiddenAt = 0;
        loadState().then(tick, noop);
      } else {
        hiddenAt = Date.now();
        sess = null;
        try { saveStats(); } catch (e) {}
        endPeek();
        save();
      }
    });
    window.addEventListener('pagehide', function () { save(); try { saveStats(); } catch (e) {} });
    listenForActions();
    listenForPress();
    listenForNav();
    // For testing from a browser session: dispatch "xfocus:report" on the
    // document and read the page details from <html data-xf-report>.
    document.addEventListener('xfocus:report', function () {
      try { document.documentElement.setAttribute('data-xf-report', pageReport()); } catch (e) {
        document.documentElement.setAttribute('data-xf-report', 'report failed: ' + e.message);
      }
    });

    setInterval(tick, 1000);
    setInterval(function () {
      if (overlayTick) overlayTick();
    }, 250);
    setInterval(scheduleScan, 1500);

    loadState().then(tick, function () { loaded = true; tick(); });
  }

  if (document.documentElement) {
    start();
  } else {
    var waitRoot = setInterval(function () {
      if (document.documentElement) { clearInterval(waitRoot); start(); }
    }, 10);
  }
})();
