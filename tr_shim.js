// Translation desk shim, runs INSIDE a hosted ICC game's document. Injected only for ?__tr=1
// (hosting.go); the desk page (/translate/<key>) embeds the game with that flag and drives it over
// postMessage:
//   host → shim  {source:'cyoacafe-tr-host', kind:'apply', map:{key:text}, full:bool}
//                {kind:'mode', mode:'dst'|'src'|'both'}  {kind:'pick', on:bool}  {kind:'highlight', key}
//                {kind:'images', map:{container: url|''|null}}
//   shim → host  {source:'cyoacafe-tr', kind:'hello'|'ready'|'pick'|'seen'|'lost', ...}
// Texts are written straight into the engine's reactive store (the same reach as cheat_shim.js), so
// the page re-renders in place: no reload, selections survive, games with project.json baked into
// app.js work too. Keys MUST match the Harvester extractor (tools/tr_desk/icc_keys.py): walk() below
// and iter_fields() there are the same algorithm. The author's own engine (CYOA Engine v5, window.game)
// has its own walk: dwWalk() = tools/tr_desk/dw_keys.py; it renders from data once, so writes re-render.

(function () {
  'use strict';
  if (window.__cyoaTrLoaded) return;
  window.__cyoaTrLoaded = true;

  // Strip the flag before the engine sees location.search (see cheat_shim.js for why).
  try {
    if (/[?&]__tr=1(&|$)/.test(location.search)) {
      var kept = location.search.slice(1).split('&').filter(function (p) { return p !== '__tr=1'; }).join('&');
      history.replaceState(history.state, '', location.pathname + (kept ? '?' + kept : '') + location.hash);
    }
  } catch (e) { }

  // Dark thin scrollbars instead of the browser's white ones. Prepended to <head>: the cheat
  // companion (same iframe, ?__cheat=1) appends its author-themed version, which wins.
  try {
    var sb = document.createElement('style');
    sb.id = 'cyoa-tr-scrollbar-style';
    sb.textContent =
      '*{scrollbar-width:thin;scrollbar-color:rgba(255,255,255,.22) transparent}' +
      '::-webkit-scrollbar{width:10px;height:10px}' +
      '::-webkit-scrollbar-track,::-webkit-scrollbar-corner{background:transparent}' +
      '::-webkit-scrollbar-thumb{background:rgba(255,255,255,.22);border-radius:8px;border:2px solid transparent;background-clip:padding-box}' +
      '::-webkit-scrollbar-thumb:hover{background:rgba(255,255,255,.36);background-clip:padding-box}';
    var hd = document.head || document.documentElement;
    hd.insertBefore(sb, hd.firstChild);
  } catch (e) { }

  // ---- engine reach (mirrors cheat_shim.js) ----
  var STORE_ACCESSORS = [
    function () { return window.debugApp; },
    function () { return document.querySelector('#app').__vue__.$store.state.app; },
    function () { return document.getElementById('__nuxt').__vue_app__.$nuxt.$pinia.state._rawValue.project.store._value.file.data; }
  ];
  var accessor = null;
  function isAppShape(a) { return !!(a && Array.isArray(a.rows) && Array.isArray(a.pointTypes)); }
  // CYOA Engine v5: GAME_DATA lives in window.game.data, UI strings in window.game.ui.
  function dwGame() {
    var g = window.game;
    return g && g.data && Array.isArray(g.data.sections) && g.ui && typeof g.initialRender === 'function' ? g : null;
  }
  function isDw() { return !!dwGame(); }
  function appReady(a) { return !!a && (isDw() ? a.sections.length > 0 : a.rows.length > 0); }
  function getApp() {
    var g = dwGame();
    if (g) return g.data;
    if (accessor) {
      var c; try { c = accessor(); } catch (e) { c = null; }
      if (isAppShape(c)) return c;
      accessor = null;
    }
    for (var i = 0; i < STORE_ACCESSORS.length; i++) {
      var a; try { a = STORE_ACCESSORS[i](); } catch (e) { a = null; }
      if (isAppShape(a)) { accessor = STORE_ACCESSORS[i]; return a; }
    }
    return null;
  }
  function engineKind() {
    if (isDw()) return 'dw5';
    var i = STORE_ACCESSORS.indexOf(accessor);
    return i === 1 ? 'classic' : i === 2 ? 'nuxt' : 'iccplus2';
  }
  function nuxtStore() {
    try { return document.getElementById('__nuxt').__vue_app__.$nuxt.$pinia._s.get('project'); } catch (e) { return null; }
  }
  // Nuxt keeps the project under a shallowRef: in-place writes render only after fresh identities.
  // v5 builds its DOM from data once: re-render after writes, keeping state and scroll.
  var dwTimer = 0;
  function dwRerender() {
    clearTimeout(dwTimer);
    dwTimer = setTimeout(function () {
      var g = dwGame();
      if (!g) return;
      var x = window.scrollX, y = window.scrollY;
      try { g.initialRender(); g.updateAfterToggle(); } catch (e) { }
      window.scrollTo(x, y);
    }, 120);
  }
  function commitStore() {
    if (isDw()) { dwRerender(); return; }
    if (engineKind() !== 'nuxt') return;
    var s = nuxtStore();
    if (!s || !s.store || !s.store.file || !s.store.file.data) return;
    var raw = s.store, d = raw.file.data;
    var nd = Object.assign({}, d, { rows: (d.rows || []).slice(), pointTypes: (d.pointTypes || []).slice() });
    try { s.store = Object.assign({}, raw, { file: Object.assign({}, raw.file, { data: nd }) }); } catch (e) { }
  }

  // ---- keys (same walk as tools/tr_desk/icc_keys.py) ----
  var ROOT_FIELDS = ['defaultBeforePoint', 'defaultAfterPoint', 'defaultBeforeReq', 'defaultAfterReq', 'defaultOrReq'];
  var VIEWER_FIELDS = ['title', 'loadingText'];
  var ROW_FIELDS = ['title', 'titleText', 'buttonText'];
  var OBJ_FIELDS = ['title', 'text', 'wordPromptText', 'wordChangeSelect', 'wordChangeDeselect'];
  var ADDON_FIELDS = ['title', 'text'];
  var AFFIX_FIELDS = ['beforeText', 'afterText', 'customText'];
  var PT_FIELDS = ['name', 'beforeText', 'afterText'];
  var CFIELD_FIELDS = ['label', 'placeholder']; // CYOA Plus customFields[] (+ options[] strings)
  var TIER_FIELDS = ['label', 'text'];          // CYOA Plus practicalTiers[]

  function arr(x) { return Array.isArray(x) ? x : []; }
  function isObj(x) { return !!x && typeof x === 'object' && !Array.isArray(x); }
  function idOf(x) {
    var v = isObj(x) ? x.id : null;
    return v == null || typeof v === 'boolean' ? '' : String(v);
  }
  // Same as dw_keys.iter_fields (= translate.py entries_of): address card:<id>/text, section:<id>/title,
  // game/ui/<key>; TECH_KEYS hold ids, conditions and paths, not text.
  var DW_TECH = {};
  ['id', 'image', 'images', 'titleImage', 'cardTemplate', 'saveKey', 'defaultCardTemplate', 'requirements',
    'requiresOr', 'requires', 'incompatible', 'showIf', 'hideIf', 'purchasableIf', 'grants', 'grantBonus',
    'limitModifiers', 'onSelect', 'onDeselect', 'sharedLimit', 'music', 'logo', 'cost', 'type', 'imageSide',
    'gridSettings', 'contributes', 'flags'].forEach(function (k) { DW_TECH[k] = 1; });
  var DW_LETTER = /[A-Za-z\u0410-\u044f\u0401\u0451\uac00-\ud7a3]/;
  var DW_FILE = /\.(png|jpe?g|gif|webp|avif|svg|mp4|webm|mp3|ogg|wav)$/i;
  function dwWalk(data) {
    var out = [];
    var seen = {};
    var ui = dwGame().ui;
    function w(val, path, container, parent, field) {
      if (isObj(val)) {
        var inUi = path[0] === 'game' && path[1] === 'ui';
        Object.keys(val).forEach(function (k) {
          if ((inUi || !DW_TECH[k]) && !(path.length === 1 && (k === 'sections' || k === 'cards'))) {
            // the engine reads UI strings from its merged copy, not from data.ui
            w(path.length === 1 && path[0] === 'game' && k === 'ui' ? ui : val[k], path.concat([k]), container, val, k);
          }
        });
      } else if (Array.isArray(val)) {
        val.forEach(function (v, i) { w(v, path.concat([String(i)]), container, val, i); });
      } else if (typeof val === 'string' && DW_LETTER.test(val) && !DW_FILE.test(val.trim())) {
        var p = path.join('/');
        while (seen[p]) p += '~';
        seen[p] = 1;
        out.push({ key: p, obj: parent, field: field, container: container });
      }
    }
    w(data, ['game'], 'game', null, null);
    arr(data.sections).forEach(function (sec) {
      var sk = 'section:' + sec.id;
      w(sec, [sk], sk, null, null);
      arr(sec.cards).forEach(function (card) { var ck = 'card:' + card.id; w(card, [ck], ck, null, null); });
    });
    return out;
  }
  function walk(app) {
    if (isDw()) return dwWalk(app);
    var out = [];
    var used = {};
    function add(container, obj, field) {
      if (Array.isArray(obj)) {
        // options[] of a custom field: field = index
        if (typeof field !== 'number' || typeof obj[field] !== 'string') return;
      } else if (!isObj(obj) || typeof obj[field] !== 'string') return;
      var k = container + '#' + (typeof field === 'number' ? 'v' + field : field);
      if (used[k]) { used[k]++; k = k + '~' + used[k]; } else used[k] = 1;
      out.push({ key: k, obj: obj, field: field, container: container });
    }
    function fields(container, obj, list) { for (var i = 0; i < list.length; i++) add(container, obj, list[i]); }
    function affixes(base, list, letter) {
      // requirements nest (requireds/orRequireds inside requireds and scores): walk them all
      arr(list).forEach(function (x, i) {
        if (!isObj(x)) return;
        var b = base + '/' + letter + i;
        fields(b, x, AFFIX_FIELDS);
        affixes(b, x.requireds, 'q');
        affixes(b, x.orRequireds, 'or');
      });
    }
    fields('$', app, ROOT_FIELDS);
    if (isObj(app.viewerConfig)) fields('$v', app.viewerConfig, VIEWER_FIELDS);
    arr(app.pointTypes).forEach(function (pt) { if (isObj(pt)) fields('p.' + idOf(pt), pt, PT_FIELDS); });
    arr(app.words).forEach(function (w) { if (isObj(w)) add('w.' + idOf(w), w, 'replaceText'); });
    function rowsOf(list, prefix) {
      arr(list).forEach(function (row) {
        if (!isObj(row)) return;
        var rk = prefix + '.' + idOf(row);
        fields(rk, row, ROW_FIELDS);
        affixes(rk, row.requireds, 'q');
        arr(row.objects).forEach(function (o) {
          if (!isObj(o)) return;
          var ok = rk + '/o.' + idOf(o);
          fields(ok, o, OBJ_FIELDS);
          arr(o.addons).forEach(function (a, i) {
            if (!isObj(a)) return;
            fields(ok + '/a' + i, a, ADDON_FIELDS);
            affixes(ok + '/a' + i, a.requireds, 'q');
            affixes(ok + '/a' + i, a.scores, 's');
          });
          affixes(ok, o.scores, 's');
          affixes(ok, o.requireds, 'q');
          arr(o.customFields).forEach(function (cf, i) {
            if (!isObj(cf)) return;
            fields(ok + '/f' + i, cf, CFIELD_FIELDS);
            arr(cf.options).forEach(function (_v, j) { add(ok + '/f' + i, cf.options, j); });
          });
          arr(o.practicalTiers).forEach(function (tier, i) { fields(ok + '/t' + i, tier, TIER_FIELDS); });
        });
      });
    }
    rowsOf(app.rows, 'r');
    rowsOf(app.backpack, 'k');
    return out;
  }

  // ---- state ----
  var hostOrigin = null;
  var refs = null;          // [{key,obj,field,container}]
  var refByKey = {};
  var originals = {};       // key → original text (first seen)
  var map = {};             // key → translated full text from the host
  var mode = 'dst';
  var picking = false;
  var lastApp = null, lastRows = null;
  var seenSent = {};
  var seenQueue = [];

  function allowedHost(o) {
    var h = ''; try { h = new URL(o).hostname; } catch (e) { }
    return /(^|\.)cyoa\.cafe$/i.test(h) || /^(localhost|127\.0\.0\.1)$/i.test(h);
  }
  function send(msg) {
    msg.source = 'cyoacafe-tr';
    try { window.parent.postMessage(msg, hostOrigin || '*'); } catch (e) { }
  }

  function plain(s) {
    return String(s || '').replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
  }
  var BOTH_FIELDS = { title: 1, text: 1, titleText: 1 };
  function valueFor(r) {
    var orig = originals[r.key];
    var tr = map[r.key];
    if (mode === 'src' || tr == null) return orig;
    if (mode === 'both' && BOTH_FIELDS[r.field] && plain(orig) && plain(orig) !== plain(tr)) {
      return tr + '<div style="opacity:.6;font-size:85%;border-top:1px dashed currentColor;margin-top:4px;padding-top:2px">' + orig + '</div>';
    }
    return tr;
  }

  function rewalk(app) {
    refs = walk(app);
    refByKey = {};
    for (var i = 0; i < refs.length; i++) {
      var r = refs[i];
      refByKey[r.key] = r;
      if (!(r.key in originals)) originals[r.key] = r.obj[r.field];
    }
    lastApp = app; lastRows = app.rows;
  }

  function applyAll(keys) {
    var app = getApp();
    if (!app) return 0;
    if (!refs || app !== lastApp || app.rows !== lastRows) rewalk(app);
    var n = 0;
    var list = keys ? keys.map(function (k) { return refByKey[k]; }) : refs;
    for (var i = 0; i < list.length; i++) {
      var r = list[i];
      if (!r) continue;
      var v = valueFor(r);
      if (v != null && r.obj[r.field] !== v) {
        // splice: Vue 2 does not see arr[i] = v (custom field options)
        try { if (Array.isArray(r.obj)) r.obj.splice(r.field, 1, v); else r.obj[r.field] = v; n++; } catch (e) { }
      }
    }
    n += applyImages();
    if (n) commitStore();
    return n;
  }

  // Accepted picture replacements (desk → {container: url | '' (removed) | null (back to original)}).
  // Shown in every mode: they are a decision, not a translation. Rows, options and addons only.
  var imgMap = {};
  var imgOrig = {};         // container → {image, defaultImage} as the game shipped
  function imageObj(container) {
    for (var i = 0; i < refs.length; i++) if (refs[i].container === container) return refs[i].obj;
    return null;
  }
  function applyImages() {
    var n = 0;
    if (!refs) return 0;
    for (var c in imgMap) {
      var o = imageObj(c);
      if (!o) continue;
      if (!(c in imgOrig)) imgOrig[c] = { image: o.image, defaultImage: o.defaultImage };
      var orig = imgOrig[c];
      var v = imgMap[c];
      var img = v == null ? orig.image : v;
      var def = v == null ? orig.defaultImage : (orig.defaultImage ? v : orig.defaultImage);
      try {
        if (o.image !== img) { o.image = img; n++; }
        if (o.defaultImage !== def) { o.defaultImage = def; n++; }
      } catch (e) { }
    }
    for (var k in imgMap) if (imgMap[k] == null) delete imgMap[k];
    return n;
  }

  // ---- DOM: cards and rows ----
  function tokenId(el, prefix) {
    for (var cur = el; cur && cur !== document.body; cur = cur.parentElement) {
      if (!cur.classList) continue;
      for (var i = 0; i < cur.classList.length; i++) {
        var c = cur.classList[i];
        if (c.indexOf(prefix) !== 0) continue;
        var rest = c.slice(prefix.length);
        if (prefix === 'row-' && /-(bg|header)$/.test(rest)) continue;
        return rest;
      }
    }
    return null;
  }
  function classicEachVm(cb) {
    var root; try { root = document.querySelector('#app').__vue__; } catch (e) { root = null; }
    if (!root) return;
    var seen = [];
    (function w(vm, d) {
      if (!vm || d > 60 || seen.indexOf(vm) !== -1) return;
      seen.push(vm); cb(vm);
      var ch = vm.$children || [];
      for (var i = 0; i < ch.length; i++) w(ch[i], d + 1);
    })(root, 0);
  }
  // [{kind:'o'|'r', id, el}] currently in the DOM
  function domTargets() {
    var out = [];
    var k = engineKind();
    if (k === 'dw5') {
      document.querySelectorAll('.card-wrapper[data-card-id]').forEach(function (el) { out.push({ kind: 'o', id: el.dataset.cardId, el: el }); });
      document.querySelectorAll('[data-section-id]').forEach(function (el) { out.push({ kind: 'r', id: el.dataset.sectionId, el: el }); });
      return out;
    }
    if (k === 'classic') {
      classicEachVm(function (vm) {
        if (!vm.$el || vm.$el.nodeType !== 1) return;
        if (vm.object && vm.object.id != null && typeof vm.activateObject === 'function') out.push({ kind: 'o', id: vm.object.id, el: vm.$el });
        else if (vm.row && vm.row.id != null && !vm.object) out.push({ kind: 'r', id: vm.row.id, el: vm.$el });
      });
      return out;
    }
    if (k === 'nuxt') {
      document.querySelectorAll('[id^="obj-"]').forEach(function (el) { out.push({ kind: 'o', id: el.id.slice(4), el: el }); });
      document.querySelectorAll('[id^="row-"]').forEach(function (el) { out.push({ kind: 'r', id: el.id.slice(4), el: el }); });
      return out;
    }
    document.querySelectorAll('[class*="choice-"]').forEach(function (el) {
      for (var i = 0; i < el.classList.length; i++) {
        var c = el.classList[i];
        if (c.indexOf('choice-') === 0) { out.push({ kind: 'o', id: c.slice(7), el: el }); return; }
      }
    });
    document.querySelectorAll('[class*="row-"]').forEach(function (el) {
      for (var i = 0; i < el.classList.length; i++) {
        var c = el.classList[i];
        if (c.indexOf('row-') === 0 && !/-(bg|header)$/.test(c)) { out.push({ kind: 'r', id: c.slice(4), el: el }); return; }
      }
    });
    return out;
  }
  function targetOf(node) {
    var k = engineKind();
    if (k === 'dw5') {
      var el = node && node.nodeType === 1 ? node : node && node.parentElement;
      var c = el && el.closest('[data-card-id]');
      if (c) return { kind: 'o', id: c.dataset.cardId };
      var s = el && el.closest('[data-section-id]');
      return s ? { kind: 'r', id: s.dataset.sectionId } : null;
    }
    if (k === 'classic') {
      for (var cur = node, i = 0; cur && i < 14; cur = cur.parentElement, i++) {
        var vm = cur.__vue__;
        if (vm && vm.object && vm.object.id != null && typeof vm.activateObject === 'function') return { kind: 'o', id: vm.object.id };
        if (vm && vm.row && vm.row.id != null && !vm.object) return { kind: 'r', id: vm.row.id };
      }
      return null;
    }
    if (k === 'nuxt') {
      for (var n = node, j = 0; n && j < 20; n = n.parentElement, j++) {
        if (n.id && n.id.indexOf('obj-') === 0) return { kind: 'o', id: n.id.slice(4) };
        if (n.id && n.id.indexOf('row-') === 0) return { kind: 'r', id: n.id.slice(4) };
      }
      return null;
    }
    var o = tokenId(node, 'choice-');
    if (o) return { kind: 'o', id: o };
    var r = tokenId(node, 'row-');
    return r ? { kind: 'r', id: r } : null;
  }
  // container of a ref: 'r.<row>' / 'r.<row>/o.<obj>' / 'r.<row>/o.<obj>/a0' ...
  function refTarget(r) {
    if (r.container.indexOf('card:') === 0) return { kind: 'o', id: r.container.slice(5) };
    if (r.container.indexOf('section:') === 0) return { kind: 'r', id: r.container.slice(8) };
    var m = /^[rk]\.(.*?)(?:\/o\.(.*?))?(?:\/[asq]\d+)*$/.exec(r.container);
    if (!m) return null;
    return m[2] != null ? { kind: 'o', id: m[2] } : { kind: 'r', id: m[1] };
  }
  function isVisible(el) {
    var b = el.getBoundingClientRect();
    if (b.width < 2 || b.height < 2) return false;
    if (b.bottom < 0 || b.top > window.innerHeight || b.right < 0 || b.left > window.innerWidth) return false;
    var st = getComputedStyle(el);
    return st.visibility !== 'hidden' && st.display !== 'none' && st.opacity !== '0';
  }

  // ---- seen ----
  function markSeen(key) {
    if (seenSent[key]) return;
    seenSent[key] = true;
    seenQueue.push(key);
  }
  function scanSeen() {
    if (!refs || document.hidden) return;
    var vis = { o: {}, r: {} };
    domTargets().forEach(function (t) { if (isVisible(t.el)) vis[t.kind][String(t.id)] = true; });
    for (var i = 0; i < refs.length; i++) {
      var r = refs[i];
      if (seenSent[r.key]) continue;
      var t = refTarget(r);
      if (!t) { markSeen(r.key); continue; } // root, point types, words: always on screen somewhere
      if (vis[t.kind][String(t.id)]) markSeen(r.key);
    }
    if (seenQueue.length && hostOrigin) {
      send({ kind: 'seen', keys: seenQueue.splice(0, seenQueue.length) });
    }
  }

  // ---- pick ----
  function pickAt(node) {
    var snippet = plain(node && (node.innerText || node.textContent)).slice(0, 600);
    var md = isDw() && dwGame().data.markdown; // v5 renders **bold**/*em* from markdown
    var t = targetOf(node);
    var scored = [];
    for (var i = 0; i < refs.length; i++) {
      var r = refs[i];
      var p = plain(r.obj[r.field]);
      if (md) p = p.replace(/[*_`]+/g, '');
      if (!p) continue;
      var s = 0;
      if (snippet) {
        if (p === snippet) s = 100;
        else if (p.indexOf(snippet) !== -1) s = 50 + 30 * snippet.length / p.length;
        else if (snippet.indexOf(p) !== -1) s = 30 + 30 * p.length / snippet.length;
      }
      var rt = refTarget(r);
      if (t && rt && rt.kind === t.kind && String(rt.id) === String(t.id)) s += s ? 25 : 5;
      if (s > 0) scored.push({ key: r.key, s: s });
    }
    scored.sort(function (a, b) { return b.s - a.s; });
    send({ kind: 'pick', keys: scored.slice(0, 8).map(function (x) { return x.key; }), text: snippet.slice(0, 200), img: imageAt(node) });
  }
  // The picture under the pick (an <img> or a CSS background up the tree) for "minor in picture"
  // reports. Inline data: images are skipped: the option key already says where it is.
  function imageAt(node) {
    for (var el = node, i = 0; el && el.nodeType === 1 && i < 5; el = el.parentElement, i++) {
      var src = el.tagName === 'IMG' ? (el.currentSrc || el.src) : '';
      if (!src) {
        var m = /url\(["']?([^"')]+)/.exec(getComputedStyle(el).backgroundImage || '');
        src = m ? m[1] : '';
      }
      if (src) {
        if (src.slice(0, 5) === 'data:') return '';
        try { return new URL(src, location.href).href.slice(0, 1000); } catch (e) { return ''; }
      }
    }
    return '';
  }
  function inCheatUI(e) {
    var host = document.getElementById('cyoa-cheat-host');
    return !!host && (e.composedPath ? e.composedPath().indexOf(host) !== -1 : host.contains(e.target));
  }
  // Phones: preventDefault on touchstart/pointerdown kills scrolling and the follow-up click, and
  // iOS fires no click on plain text at all, so a touch pick is a short still tap (pointerdown→up).
  var tap = null, lastTouch = 0;
  function onPickEvent(e) {
    if (!picking || inCheatUI(e)) return;
    e.stopPropagation(); e.stopImmediatePropagation();
    var touch = e.pointerType === 'touch' || e.pointerType === 'pen';
    if (e.type === 'pointerdown' && touch) { tap = { x: e.clientX, y: e.clientY, t: Date.now() }; return; }
    if (e.type === 'pointercancel') { tap = null; return; }
    if (e.type === 'pointerup' && touch) {
      var ok = tap && Math.abs(e.clientX - tap.x) < 12 && Math.abs(e.clientY - tap.y) < 12 && Date.now() - tap.t < 700;
      tap = null;
      lastTouch = Date.now();
      if (ok && refs) pickAt(document.elementFromPoint(e.clientX, e.clientY) || e.target);
      return;
    }
    if (e.type === 'touchstart' || e.type === 'touchend' || e.type === 'pointerdown' || e.type === 'pointerup') return;
    e.preventDefault(); // mouse down/up and click: keep the engine from selecting the choice
    if (e.type === 'click' && refs && Date.now() - lastTouch > 800) pickAt(e.target); // not the click a tap synthesizes
  }
  ['pointerdown', 'pointerup', 'pointercancel', 'mousedown', 'mouseup', 'touchstart', 'touchend', 'click'].forEach(function (t) {
    window.addEventListener(t, onPickEvent, { capture: true, passive: false });
  });
  var pickStyle = null;
  function setPicking(on) {
    picking = !!on;
    if (picking && !pickStyle) {
      pickStyle = document.createElement('style');
      pickStyle.textContent = '*{cursor:crosshair!important;-webkit-user-select:none!important;user-select:none!important;-webkit-touch-callout:none!important}';
      document.head.appendChild(pickStyle);
    } else if (!picking && pickStyle) { pickStyle.remove(); pickStyle = null; }
  }

  // ---- highlight ----
  function highlight(key) {
    var r = refByKey[key];
    if (!r) return;
    var t = refTarget(r);
    if (!t) return;
    var hit = null;
    domTargets().some(function (d) { if (d.kind === t.kind && String(d.id) === String(t.id)) { hit = d.el; return true; } return false; });
    if (!hit) { send({ kind: 'lost', key: key }); return; }
    hit.scrollIntoView({ block: 'center', behavior: 'smooth' });
    var prev = hit.style.outline, prevOff = hit.style.outlineOffset;
    hit.style.outline = '3px solid #ffb300'; hit.style.outlineOffset = '2px';
    setTimeout(function () { hit.style.outline = prev; hit.style.outlineOffset = prevOff; }, 2200);
  }

  // ---- host messages ----
  window.addEventListener('message', function (e) {
    var d = e.data;
    if (!d || d.source !== 'cyoacafe-tr-host' || !allowedHost(e.origin)) return;
    var first = !hostOrigin;
    hostOrigin = e.origin;
    // The host may start listening after our 'ready' went out: repeat it on first contact.
    if (first && announced) send({ kind: 'ready', engine: engineKind(), keys: refs.map(function (r) { return r.key; }) });
    if (d.kind === 'apply') {
      if (d.full) map = {};
      var keys = [];
      for (var k in (d.map || {})) {
        if (d.map[k] == null) delete map[k]; else map[k] = d.map[k];
        keys.push(k);
      }
      applyAll(d.full ? null : keys);
    } else if (d.kind === 'mode') {
      mode = d.mode === 'src' || d.mode === 'both' ? d.mode : 'dst';
      applyAll(null);
    } else if (d.kind === 'images') {
      for (var c in (d.map || {})) imgMap[c] = d.map[c];
      applyAll([]);
    } else if (d.kind === 'pick') {
      setPicking(d.on);
    } else if (d.kind === 'highlight') {
      highlight(d.key);
    }
  });

  // ---- boot: wait for the engine, announce, keep texts applied ----
  var announced = false;
  var started = Date.now();
  function tick() {
    var app = getApp();
    if (appReady(app)) {
      if (!announced || app !== lastApp || app.rows !== lastRows) {
        rewalk(app);
        applyAll(null);
        if (!announced) {
          announced = true;
          send({ kind: 'ready', engine: engineKind(), keys: refs.map(function (r) { return r.key; }) });
        }
      }
      scanSeen();
    } else if (!announced) {
      send({ kind: 'hello' });
      if (Date.now() - started > 120000) return; // engine never showed up: stop polling
    }
    setTimeout(tick, announced ? 2000 : 400);
  }
  tick();
})();
