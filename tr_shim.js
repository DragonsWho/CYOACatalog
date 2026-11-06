// Translation desk shim, runs INSIDE a hosted ICC game's document. Injected only for ?__tr=1
// (hosting.go); the desk page (/translate/<key>) embeds the game with that flag and drives it over
// postMessage:
//   host → shim  {source:'cyoacafe-tr-host', kind:'apply', map:{key:text}, full:bool}
//                {kind:'mode', mode:'dst'|'src'|'both'}  {kind:'pick', on:bool}  {kind:'highlight', key}
//                {kind:'images', map:{container: url|''|null}}  {kind:'expand', on:bool} (ICC: show hidden rows)
//                {kind:'follow', on:bool} – stream where the cards are while the game scrolls
//   shim → host  {source:'cyoacafe-tr', kind:'hello'|'ready'|'pick'|'seen'|'lost', ...}
//                {kind:'present', keys} – fields whose row/card is rendered now (the desk can point there)
//                {kind:'expanded', on, rows, cards}  {kind:'clicked', keys, target} – a click while playing
//                following: {kind:'targets', map:{'o:<id>'|'r:<id>': keys}} after each walk,
//                {kind:'view', keys} – fields on screen, top to bottom,
//                {kind:'pos', h, t:[target, top, bottom, …]} – every scrolled frame, rows: their own part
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

  // With a mouse: dark scrollbars instead of the browser's white ones, wider than the cheat companion's
  // thin ones (same iframe, ?__cheat=1) – on the desk the game's bar sits right next to the panel's
  // drag strip. Touch screens keep the companion's bar, the catalogue's one. !important beats the
  // companion's rules; both standard properties go back to auto, or Chrome ignores the
  // ::-webkit-scrollbar ones (Firefox then shows its default bar).
  try {
    var sb = document.createElement('style');
    sb.id = 'cyoa-tr-scrollbar-style';
    sb.textContent = '@media (pointer:fine){' +
      '*{scrollbar-width:auto!important;scrollbar-color:auto!important}' +
      '::-webkit-scrollbar{width:16px!important;height:16px!important}' +
      '::-webkit-scrollbar-track,::-webkit-scrollbar-corner{background:transparent!important}' +
      '::-webkit-scrollbar-thumb{background:rgba(255,255,255,.26)!important;border-radius:8px!important;border:3px solid transparent!important;background-clip:padding-box!important}' +
      '::-webkit-scrollbar-thumb:hover{background:rgba(255,255,255,.42)!important;background-clip:padding-box!important}}';
    var hd = document.head || document.documentElement;
    hd.insertBefore(sb, hd.firstChild);
  } catch (e) { }

  // ---- engine reach (mirrors cheat_shim.js) ----
  var STORE_ACCESSORS = [
    function () { return window.debugApp; },
    function () { return document.querySelector('#app').__vue__.$store.state.app; },
    function () { return document.getElementById('__nuxt').__vue_app__.$nuxt.$pinia.state._rawValue.project.store._value.file.data; },
    // Lands of Magi: own vanilla engine over an ICC-shaped project (window.magiCyoa = CyoaEngine.Engine)
    function () { return window.magiCyoa.project; }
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
    return i === 1 ? 'classic' : i === 2 ? 'nuxt' : i === 3 ? 'magi' : 'iccplus2';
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
  // Magi's render() is private: feed its own save state back through its "load" input, the one public
  // path that re-renders (keeps the build), then hide the "loaded" toast and restore the scroll.
  var magiTimer = 0;
  function magiRerender() {
    clearTimeout(magiTimer);
    magiTimer = setTimeout(function () {
      var eng = window.magiCyoa, inp = document.getElementById('load-input');
      if (!eng || !inp || typeof DataTransfer !== 'function') return;
      var x = window.scrollX, y = window.scrollY;
      try {
        var dt = new DataTransfer();
        dt.items.add(new File([JSON.stringify(eng.saveState())], 'state.json', { type: 'application/json' }));
        inp.files = dt.files;
        inp.dispatchEvent(new Event('change'));
      } catch (e) { return; }
      setTimeout(function () {
        var st = document.getElementById('status');
        if (st) st.classList.remove('show');
        window.scrollTo(x, y);
      }, 60);
    }, 150);
  }
  function commitStore() {
    if (isDw()) { dwRerender(); return; }
    if (engineKind() === 'magi') { magiRerender(); return; }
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
  var visSince = {};        // 'o:<id>' / 'r:<id>' → when it came on screen (kept while it stays)
  var READ_MS = 3000;       // on screen this long = read; scrolling past doesn't count
  var seenQueue = [];
  var keysByTarget = {};    // 'o:<id>' / 'r:<id>' → keys inside that card / row
  var presentSig = '', viewSig = '';
  var following = false;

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
    keysByTarget = {};
    for (var i = 0; i < refs.length; i++) {
      var r = refs[i];
      refByKey[r.key] = r;
      if (!(r.key in originals)) originals[r.key] = r.obj[r.field];
      var t = r.t = refTarget(r); // fixed per walk: kept on the ref for the scans
      if (t) (keysByTarget[t.kind + ':' + t.id] = keysByTarget[t.kind + ':' + t.id] || []).push(r.key);
    }
    lastApp = app; lastRows = app.rows;
    if (following) send({ kind: 'targets', map: keysByTarget });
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
    // a component tree has no cycles: no visited list (an indexOf over it was O(n²) every scan)
    (function w(vm, d) {
      if (!vm || d > 60) return;
      cb(vm);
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
    if (k === 'magi') {
      document.querySelectorAll('[data-object-id]').forEach(function (el) { out.push({ kind: 'o', id: el.dataset.objectId, el: el }); });
      document.querySelectorAll('section.cyoa-row[id^="row-"]').forEach(function (el) { out.push({ kind: 'r', id: el.id.slice(4), el: el }); });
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
    if (k === 'magi') {
      var me = node && node.nodeType === 1 ? node : node && node.parentElement;
      var mc = me && me.closest('[data-object-id]');
      if (mc) return { kind: 'o', id: mc.dataset.objectId };
      var ms = me && me.closest('section.cyoa-row[id^="row-"]');
      return ms ? { kind: 'r', id: ms.id.slice(4) } : null;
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
    var vis = { o: {}, r: {} }, rendered = { o: {}, r: {} }, now = Date.now(), since = {};
    domTargets().forEach(function (t) {
      var id = String(t.id), tk = t.kind + ':' + id;
      rendered[t.kind][id] = true;
      if (!isVisible(t.el)) return;
      since[tk] = visSince[tk] || now;
      if (now - since[tk] >= READ_MS) vis[t.kind][id] = true;
    });
    visSince = since;
    var present = [];
    for (var i = 0; i < refs.length; i++) {
      var r = refs[i];
      var t = r.t;
      if (!t || rendered[t.kind][String(t.id)]) present.push(r.key);
      if (seenSent[r.key]) continue;
      if (!t) { markSeen(r.key); continue; } // root, point types, words: always on screen somewhere
      if (vis[t.kind][String(t.id)]) markSeen(r.key);
    }
    if (seenQueue.length && hostOrigin) {
      send({ kind: 'seen', keys: seenQueue.splice(0, seenQueue.length) });
    }
    // present: only when it changed (rows appear and vanish as the reader picks)
    var sig = present.length + ':' + hashStr(present.join('|'));
    if (hostOrigin && sig !== presentSig) { presentSig = sig; send({ kind: 'present', keys: present }); }
  }
  function hashStr(str) {
    var h = 5381;
    for (var i = 0; i < str.length; i++) h = ((h << 5) + h + str.charCodeAt(i)) | 0;
    return h;
  }

  // ---- view: what is on screen, for the desk's list to follow the game ----
  // Only while following. Screen order; what counts as on screen is said below.
  function scanView() {
    if (!following || !refs || !hostOrigin || document.hidden) return;
    var h = window.innerHeight, hits = [];
    liveTargets().forEach(function (t) {
      var b = t.el.getBoundingClientRect();
      if (b.height < 2) return;
      // A row's own lines (title, text) sit at its top: the row counts while that top is on screen.
      // A card counts while most of it is visible, also when its top edge is scrolled off.
      var vis = Math.min(b.bottom, h) - Math.max(b.top, 0);
      if (t.kind === 'r' ? (b.top < -20 || b.top > h * 0.9) : vis < Math.min(b.height, h) * 0.4) return;
      hits.push({ k: t.kind + ':' + t.id, top: Math.max(b.top, 0), left: b.left });
    });
    hits.sort(function (a, b) { return a.top - b.top || a.left - b.left; });
    var keys = [], seen = {};
    hits.forEach(function (x) { (keysByTarget[x.k] || []).forEach(function (k) { if (!seen[k]) { seen[k] = 1; keys.push(k); } }); });
    keys = keys.slice(0, 80);
    var sig = keys.join('|');
    if (sig !== viewSig) { viewSig = sig; send({ kind: 'view', keys: keys }); }
  }
  var viewTimer = 0;
  document.addEventListener('scroll', function () {
    queuePos();
    if (viewTimer) return;
    viewTimer = setTimeout(function () { viewTimer = 0; scanView(); }, 250);
  }, { capture: true, passive: true });
  window.addEventListener('resize', function () { tcache = null; queuePos(); });

  // ---- follow: where cards and rows are, every frame the game scrolls. The desk maps them to its
  // list and scrolls along. A row reports only its own part (title, text): its top down to its first
  // card. Targets are re-collected at most twice a second (the classic engine walks all its components).
  var posRaf = 0, tcache = null, tcacheAt = 0;
  function liveTargets() {
    var now = Date.now();
    if (tcache && now - tcacheAt < 500) return tcache;
    // One element per card / row: the outermost (classic ICC wraps each line of a row's grid in a
    // component that carries the row too).
    var seen = {}, rowByEl = new Map();
    var ts = domTargets().filter(function (t) { var k = t.kind + ':' + t.id; if (seen[k]) return false; seen[k] = 1; return true; });
    ts.forEach(function (t) { if (t.kind === 'r') rowByEl.set(t.el, t); });
    ts.forEach(function (t) {
      if (t.kind !== 'o') return;
      for (var p = t.el.parentElement, i = 0; p && i < 40; p = p.parentElement, i++) {
        var r = rowByEl.get(p);
        if (r) { if (!r.first) r.first = t; return; }
      }
    });
    tcache = ts; tcacheAt = now;
    return ts;
  }
  // Everything from a screen above to two below, plus the nearest few with text beyond that: the desk
  // always has something above and below the screen to measure between (long picture stretches).
  function sendPos() {
    posRaf = 0;
    if (!following || !refs || !hostOrigin || document.hidden) return;
    var h = window.innerHeight, w = window.innerWidth, out = [], above = [], below = [];
    liveTargets().forEach(function (t) {
      if (!t.el.isConnected) return;
      var b = t.el.getBoundingClientRect();
      if (b.height < 2 || b.right < 0 || b.left > w) return;
      var bottom = b.bottom;
      if (t.first && t.first.el.isConnected) {
        var f = t.first.el.getBoundingClientRect();
        if (f.height >= 2) bottom = Math.max(b.top + 1, Math.min(bottom, f.top));
      }
      var x = [t.kind + ':' + t.id, Math.round(b.top), Math.round(bottom)];
      if (bottom < -h) { if (keysByTarget[x[0]]) above.push(x); } else if (b.top > 2 * h) { if (keysByTarget[x[0]]) below.push(x); } else out.push(x[0], x[1], x[2]);
    });
    above.sort(function (a, b) { return b[2] - a[2]; });
    below.sort(function (a, b) { return a[1] - b[1]; });
    above.slice(0, 3).concat(below.slice(0, 3)).forEach(function (x) { out.push(x[0], x[1], x[2]); });
    send({ kind: 'pos', h: h, t: out });
  }
  function queuePos() { if (following && !posRaf) posRaf = requestAnimationFrame(sendPos); }
  function setFollowing(on) {
    following = !!on;
    if (!following) return;
    viewSig = ''; tcache = null;
    send({ kind: 'targets', map: keysByTarget });
    scanView();
    queuePos();
  }

  // ---- expand (ICC): show what the game hides until something is picked – rows with requirements,
  // cards hidden by styling filters, addons. Restorable. The same reach as cheat_shim.js
  // "Expand hidden sections" / "Show hidden cards" / "Show all addons". Plus cards the author hid
  // outright (secret endings and the like), so a proofreader reaches every text: field → shown value.
  var VIS_FLAGS = ['reqFilterVisibleIsOn', 'unselFilterVisibleIsOn', 'selFilterVisibleIsOn'];
  var OBJ_SHOWN = { viewerHidden: false, hideUntilRequired: false, isVisible: true };
  var expanded = null;
  function eachObj(row, fn) {
    (row.objects || []).forEach(function (o) { fn(o); if (o.objects && o.objects.length) eachObj(o, fn); });
  }
  function stylingsOf(app) {
    var out = [];
    function push(st) { if (st && typeof st === 'object' && out.indexOf(st) === -1) out.push(st); }
    push(app.styling);
    (app.rows || []).forEach(function (r) { push(r.styling); eachObj(r, function (o) { push(o.styling); }); });
    ['objectDesignGroups', 'rowDesignGroups'].forEach(function (k) { (app[k] || []).forEach(function (g) { push(g.styling); }); });
    return out;
  }
  function setExpand(on) {
    var app = getApp();
    if (!app || isDw()) { send({ kind: 'expanded', on: false, rows: 0, unsupported: true }); return; }
    if (on && !expanded) {
      expanded = { rows: [], styl: [], objs: [], addons: 'showAllAddons' in app ? app.showAllAddons : undefined };
      app.rows.forEach(function (r) {
        if (r.requireds && r.requireds.length) { expanded.rows.push([r, r.requireds]); r.requireds = []; }
        eachObj(r, function (o) {
          Object.keys(OBJ_SHOWN).forEach(function (f) {
            if (f in o && !!o[f] !== OBJ_SHOWN[f]) { expanded.objs.push([o, f, o[f]]); o[f] = OBJ_SHOWN[f]; }
          });
        });
      });
      stylingsOf(app).forEach(function (st) {
        var snap = {}, any = false;
        VIS_FLAGS.forEach(function (f) { if (st[f]) { snap[f] = st[f]; st[f] = false; any = true; } });
        if (any) expanded.styl.push([st, snap]);
      });
      if (expanded.addons !== undefined) app.showAllAddons = 1000000;
    } else if (!on && expanded) {
      expanded.rows.forEach(function (x) { x[0].requireds = x[1]; });
      expanded.styl.forEach(function (x) { Object.keys(x[1]).forEach(function (f) { x[0][f] = x[1][f]; }); });
      expanded.objs.forEach(function (x) { x[0][x[1]] = x[2]; });
      if (expanded.addons !== undefined) app.showAllAddons = expanded.addons;
      expanded = null;
    }
    commitStore();
    var cards = [];
    (expanded ? expanded.objs : []).forEach(function (x) { if (cards.indexOf(x[0]) === -1) cards.push(x[0]); });
    send({ kind: 'expanded', on: !!expanded, rows: expanded ? expanded.rows.length : 0, cards: cards.length });
    setTimeout(function () { presentSig = ''; tcache = null; scanSeen(); scanView(); queuePos(); }, 400);
  }

  // ---- credits preview ----
  // The credits row of the release (title/HTML/place from the server, tr_credits.go), shown in the
  // desk's game the way the publish worker adds it (icc_keys.append_credits – keep the shape in sync).
  var CREDITS_ID = 'cafe-tr-credits';
  var creditsEl = null; // where the row landed (for picks on it)
  var ROW_RESET = { isButtonRow: false, isResultRow: false, isInfoRow: false, resultGroupId: '', buttonId: '', debugTitle: '',
    image: '', isPrivateStyling: false, isEditModeOn: false, isRequirementOpen: false, allowedChoices: 0, currentChoices: 0 };
  function setCredits(d) {
    var app = getApp();
    var kind = app ? engineKind() : '';
    if (!app || isDw() || kind === 'magi') { send({ kind: 'credits', ok: false, unsupported: true, engine: kind }); return; }
    var rows = app.rows;
    creditsEl = null;
    for (var i = rows.length - 1; i >= 0; i--) if (rows[i] && rows[i].id === CREDITS_ID) rows.splice(i, 1);
    if (expanded) expanded.rows = expanded.rows.filter(function (x) { return x[0].id !== CREDITS_ID; });
    var gated = false;
    var at = -1;
    if (d.on) {
      at = rows.length;
      if (d.after) for (var a = 0; a < rows.length; a++) if (rows[a] && idOf(rows[a]) === String(d.after)) { at = a + 1; break; }
      // the look of the row it follows (the game's end), else the first row; never half width
      var anchor = at > 0 && rows[at - 1] && typeof rows[at - 1] === 'object' ? rows[at - 1] : null;
      var base = anchor;
      for (var j = 0; !base && j < rows.length; j++) if (rows[j] && typeof rows[j] === 'object') base = rows[j];
      var row = {};
      if (base) for (var k in base) { var v = base[k]; if (v === null || typeof v !== 'object') row[k] = v; }
      for (var r in ROW_RESET) row[r] = ROW_RESET[r];
      row.id = CREDITS_ID; row.objects = []; row.requireds = []; row.rowDesignGroups = [];
      row.title = d.title || ''; row.titleText = d.html || ''; row.rowJustify = 'center';
      if ('width' in row) row.width = false; // ICC: true = a half-width row
      if (base && 'groups' in base) row.groups = [];
      if (!('template' in row)) row.template = 1;
      if (!('objectWidth' in row)) row.objectWidth = 'col-md-3';
      if (!('buttonText' in row)) row.buttonText = 'Click';
      // the same conditions as the row it follows: a story's end opens by a choice, the credits with it
      var areqs = anchor && anchor.requireds;
      if (expanded && anchor) expanded.rows.forEach(function (x) { if (x[0] === anchor) areqs = x[1]; }); // «Whole game» cleared them
      if (Array.isArray(areqs) && areqs.length) {
        var reqs = JSON.parse(JSON.stringify(areqs));
        gated = true;
        if (expanded) expanded.rows.push([row, reqs]); else row.requireds = reqs; // «Whole game» shows it now
      }
      rows.splice(at, 0, row);
    }
    commitStore();
    // where it landed, and the way there
    setTimeout(function () {
      var el = null;
      if (d.on) {
        // paragraphs join without spaces in textContent: compare with all whitespace dropped
        var squash = function (x) { return String(x || '').replace(/\s+/g, ''); };
        var want = squash(plain(d.title) + plain(d.html)).slice(0, 60);
        var all = document.querySelectorAll('div,section,p');
        for (var n = all.length - 1; n >= 0; n--) {
          var t = squash(all[n].textContent);
          if (t.indexOf(want) !== -1 && t.length < want.length + 3000) { el = all[n]; break; }
        }
        creditsEl = el;
        if (el && d.scroll) {
          // pictures above still load and push the page: land again after they settle
          var target = el;
          [0, 1200, 3000].forEach(function (ms) { setTimeout(function () { target.scrollIntoView({ block: 'center' }); }, ms); });
          var prev = el.style.outline;
          el.style.outline = '3px solid #ffb300';
          setTimeout(function () { el.style.outline = prev; }, 5000);
        }
      }
      var rect = el ? el.getBoundingClientRect() : null;
      send({ kind: 'credits', ok: !d.on || !!el, on: !!d.on, index: at, rows: rows.length, engine: kind, gated: gated, expanded: !!expanded,
        visible: !!(rect && rect.height > 0 && rect.width > 0), atEnd: at === rows.length - 1 });
    }, 700);
  }

  // ---- pick ----
  // The fields under a node, best match first: its text against every field, plus its card / row.
  // Plain text per field, kept while the field holds the same string (every click in the game
  // scores all fields: re-stripping tags of thousands of them each time lagged big games).
  var plainCache = {};
  function plainOf(r, md) {
    var raw = r.obj[r.field], c = plainCache[r.key];
    if (c && c.raw === raw && c.md === md) return c.p;
    var p = plain(raw);
    if (md) p = p.replace(/[*_`]+/g, '');
    plainCache[r.key] = { raw: raw, md: md, p: p };
    return p;
  }
  function keysAt(node) {
    var snippet = plain(node && (node.innerText || node.textContent)).slice(0, 600);
    var md = !!(isDw() && dwGame().data.markdown); // v5 renders **bold**/*em* from markdown
    var t = targetOf(node);
    var scored = [];
    for (var i = 0; i < refs.length; i++) {
      var r = refs[i];
      var p = plainOf(r, md);
      if (!p) continue;
      var s = 0;
      if (snippet) {
        if (p === snippet) s = 100;
        else if (p.indexOf(snippet) !== -1) s = 50 + 30 * snippet.length / p.length;
        else if (snippet.indexOf(p) !== -1) s = 30 + 30 * p.length / snippet.length;
      }
      var rt = r.t;
      if (t && rt && rt.kind === t.kind && String(rt.id) === String(t.id)) s += s ? 25 : 5;
      if (s > 0) scored.push({ key: r.key, s: s });
    }
    scored.sort(function (a, b) { return b.s - a.s; });
    return { keys: scored.slice(0, 8).map(function (x) { return x.key; }), snippet: snippet, target: t };
  }
  function pickAt(node) {
    // the credits row is not a line of the game: the desk offers a comment instead of an edit
    for (var el = node; el && el.nodeType === 1; el = el.parentElement) {
      if (el === creditsEl || String(el.className || '').indexOf(CREDITS_ID) !== -1) { send({ kind: 'creditsPick' }); return; }
    }
    var k = keysAt(node);
    send({ kind: 'pick', keys: k.keys, text: k.snippet.slice(0, 200), img: imageAt(node) });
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
  // A click while playing (not picking) goes to the game as usual; the desk only marks those lines.
  window.addEventListener('click', function (e) {
    if (picking || !refs || !hostOrigin || inCheatUI(e)) return;
    var k = keysAt(e.target);
    if (!k.target || !k.keys.length) return;
    send({ kind: 'clicked', keys: k.keys, target: keysByTarget[k.target.kind + ':' + k.target.id] || [] });
  }, true);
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
    } else if (d.kind === 'expand') {
      setExpand(!!d.on);
    } else if (d.kind === 'follow') {
      setFollowing(d.on);
    } else if (d.kind === 'credits') {
      setCredits(d);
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
      scanView();
    } else if (!announced) {
      send({ kind: 'hello' });
      if (Date.now() - started > 120000) return; // engine never showed up: stop polling
    }
    setTimeout(tick, announced ? 2000 : 400);
  }
  tick();
})();
