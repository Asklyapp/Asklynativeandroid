// ============================================
// SOFT KEYBOARD (iPad / tablets / Duo unfolded) — lives inside this file now
// ============================================
// Replaces the native iOS keyboard on touch tablets + Duo unfolded. Fields get
// inputmode="none" (native keyboard never opens, focus/caret/hardware keys still
// work); keys are inserted into the focused field like real typing.
// RAIL: the keyboard is appended to <body>, which the rail layout narrows and
// transforms, so it stops at #duoRail (plus a measured guard).
// HEIGHT: window.AsklySoftKB.height() · CSS var --askly-kb-h on <html> ·
// 'askly-softkb' event {open,height,reason} — the lift engine below uses it.
// Test: ?softkb=1 forces on, ?softkb=0 forces off.
(function () {
  'use strict';
  if (window.AsklySoftKB) return;

  var Duo = window.AsklyDuo;

  // ───────────────────────── should we replace the native keyboard? ─────────
  function param(k) { try { return new URLSearchParams(location.search).get(k); } catch (e) { return null; } }
  function store(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function wanted() {
    var f = param('softkb') || store('askly_softkb');
    if (window.AsklyNativeKB) return false;          // Android app: the real keyboard + height from the app
    if (f === '0') return false;
    if (f === '1') return true;
    if (!Duo) return false;
    // touch devices only: desktops with a wide window count as "tablet" in AsklyDuo
    if ((navigator.maxTouchPoints || 0) <= 0) return false;
    if (looksFolded()) return false;                 // closed Duo -> native keyboard
    return Duo.isTablet() || Duo.isOpen();
  }
  // Closed Duo (outer display), judged by the VIEWPORT shape. screen.* is NOT trusted here: after
  // folding it can keep reporting the inner display, which made isOpen() stay true and kept our
  // keyboard (and inputmode="none") active on the folded screen. Real iPads are never "folded",
  // unless the screen itself says 466x678.
  function looksFolded() {
    var w = innerWidth, h = innerHeight, r = h / w;
    var shape = w >= 376 && w <= 472 && r >= 1.30 && r <= 1.75;
    if (!shape) return false;
    if (!(Duo && Duo.isIPad && Duo.isIPad())) return true;
    var a = Math.min(screen.width, screen.height), b = Math.max(screen.width, screen.height);
    return Math.abs(a - 466) <= 4 && Math.abs(b - 678) <= 4;
  }

  // ───────────────────────── layouts ────────────────────────────────────────
  var W = { '⇧': 1.5, '⌫': 1.5, '#+=': 1.5, '123': 1.5, '.?123': 2, 'ABC': 2, 'return': 2.2, 'space': 5.5, 'hide': 1.3, '_': .5 };
  var NAV = { '.?123': 'n', '123': 'n', '#+=': 's', 'ABC': 'a' };
  var LAYOUT = {
    a: [ 'qwertyuiop'.split(''),
         ['_'].concat('asdfghjkl'.split(''), '_'),
         ['⇧'].concat('zxcvbnm'.split(''), '⌫'),
         ['.?123', 'space', 'return', 'hide'] ],
    n: [ '1234567890'.split(''),
         ['-', '/', ':', ';', '(', ')', '$', '&', '@', '"'],
         ['#+=', '.', ',', '?', '!', "'", '⌫'],
         ['ABC', 'space', 'return', 'hide'] ],
    s: [ ['[', ']', '{', '}', '#', '%', '^', '*', '+', '='],
         ['_', '\\', '|', '~', '<', '>', '€', '£', '¥', '`'],
         ['123', '.', ',', '?', '!', "'", '⌫'],
         ['ABC', 'space', 'return', 'hide'] ]
  };
  var ICON = {
    '⇧': '<svg viewBox="0 0 24 24"><path d="M12 3.5 3.5 12.5H8v6h8v-6h4.5z"/></svg>',
    '⌫': '<svg viewBox="0 0 24 24"><path d="M9 5h11a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H9l-6.5-7z"/><path d="m12.5 9.5 5 5m0-5-5 5"/></svg>',
    'hide': '<svg viewBox="0 0 24 24"><rect x="2.5" y="4" width="19" height="11" rx="2"/><path d="M8 19l4 3 4-3"/></svg>'
  };
  var ENTER_LABEL = { enter: 'return', done: 'done', go: 'go', next: 'next', previous: 'prev', search: 'search', send: 'send' };

  // ───────────────────────── state ──────────────────────────────────────────
  var active = false, open = false, built = false;
  var kb = null, panes = {}, shiftEl = null;
  var mode = 'a', shift = 0, lastShiftTap = 0;
  var total = 0, hideT = null, hwMode = false;
  var held = new Map();

  // ───────────────────────── fields ─────────────────────────────────────────
  var OK_TYPES = /^(text|password|search|url|tel|email|number)$/;
  function eligible(el) {
    if (!el || el.nodeType !== 1 || el.disabled || el.readOnly) return false;
    if (el.tagName === 'TEXTAREA') return true;
    return el.tagName === 'INPUT' && OK_TYPES.test(el.type || 'text');
  }
  function cur() { var el = document.activeElement; return eligible(el) ? el : null; }

  // inputmode="none": the native keyboard stays closed, focus/caret/hardware keys still work.
  function tag(el) {
    if (!eligible(el) || el.dataset.skb) return;
    el.dataset.skb = '1';
    el.dataset.skbPrev = el.hasAttribute('inputmode') ? el.getAttribute('inputmode') : '';
    el.setAttribute('inputmode', 'none');
  }
  function untag(el) {
    if (!el.dataset.skb) return;
    var t = el.type;
    el.setAttribute('inputmode', el.dataset.skbPrev ||
      (t === 'email' ? 'email' : t === 'url' ? 'url' : t === 'tel' ? 'tel' : t === 'search' ? 'search' : t === 'number' ? 'decimal' : 'text'));
    delete el.dataset.skb; delete el.dataset.skbPrev;
  }
  function eachField(fn) { Array.prototype.forEach.call(document.querySelectorAll('input,textarea'), fn); }
  var moTimer = null;
  var mo = new MutationObserver(function () {
    if (!active || moTimer) return;
    moTimer = requestAnimationFrame(function () { moTimer = null; eachField(tag); });
  });

  // ───────────────────────── styles + DOM ───────────────────────────────────
  function injectStyle() {
    var st = document.createElement('style');
    st.id = 'askly-softkb-style';
    st.textContent = [
      '.skb{--kbg:#2c2c2f;--key:#737377;--sp:#4a4a4e;--txt:#fff;--sh:#161618;',
      ' position:absolute;left:0;right:0;bottom:0;z-index:2147482000;box-sizing:border-box;',
      ' height:calc(var(--skb-keys,200px) + env(safe-area-inset-bottom,0px));padding-bottom:env(safe-area-inset-bottom,0px);',
      ' background:var(--kbg);color:var(--txt);user-select:none;-webkit-user-select:none;-webkit-touch-callout:none;',
      ' touch-action:manipulation;-webkit-tap-highlight-color:transparent;',
      ' transform:translateY(100%);visibility:hidden;transition:transform .2s ease-in,visibility 0s .2s}',
      'body.light-mode .skb{--kbg:#d2d5db;--key:#fff;--sp:#acb1bc;--txt:#000;--sh:#898a8d}',
      '.skb.open{transform:none;visibility:visible;transition:transform .26s cubic-bezier(.2,.8,.2,1)}',
      '@media (prefers-reduced-motion:reduce){.skb,.skb.open{transition:none}}',
      '.skb-c{height:100%;container-type:inline-size}',
      '.skb-in{height:100%;display:flex;flex-direction:column;gap:max(7px,2.4cqw);padding:1.5cqw 1cqw 1.2cqw;box-sizing:border-box}',
      '.skb-pane{flex:1;min-height:0;display:flex;flex-direction:column;gap:max(7px,2.4cqw)}',
      '.skb-pane[hidden]{display:none}',
      '.skb-row{flex:1;display:flex;gap:max(3px,1.2cqw);min-height:0}',
      '.skb-k{flex:1;position:relative;display:flex;align-items:center;justify-content:center;min-width:0;',
      ' border-radius:max(5px,1.1cqw);background:var(--key);box-shadow:0 1px 0 var(--sh);color:var(--txt);',
      ' font:400 clamp(18px,4.2cqw,30px)/1 -apple-system,"SF Pro Text","SF Pro",system-ui,"Helvetica Neue",Arial,sans-serif;cursor:pointer}',
      '.skb-k b{font-weight:inherit;pointer-events:none}',
      '.skb-sp{background:var(--sp);font-size:clamp(14px,3.1cqw,22px)}',
      '.skb-k[data-k="space"]{touch-action:none}',
      '.skb-gl{font-size:clamp(16px,3.6cqw,26px)}',
      '.skb-k svg{width:1.5em;height:1.5em;pointer-events:none;fill:none;stroke:currentColor;stroke-width:1.7;stroke-linejoin:round;stroke-linecap:round}',
      '.skb-k.d{background:var(--sp)}',
      '.skb-sp.d{background:var(--key)}',
      '.skb-k.on{background:var(--key)}.skb-k.on svg{fill:currentColor}',
      '.skb-k.lock::after{content:"";position:absolute;left:28%;right:28%;bottom:12%;height:max(2px,.4cqw);border-radius:2px;background:currentColor}',
      '.skb-sg{flex:.5}',
      '.skb-pop{display:none;position:absolute;bottom:calc(100% + 3px);left:50%;width:150%;height:135%;transform:translateX(-50%);',
      ' align-items:center;justify-content:center;background:var(--key);border-radius:max(8px,1.5cqw);',
      ' box-shadow:0 2px 8px rgba(0,0,0,.35);font-style:normal;font-size:1.55em;z-index:5;pointer-events:none}',
      '.skb-k.d .skb-pop{display:flex}',
      '.skb-k.f .skb-pop{left:0;transform:none}.skb-k.l .skb-pop{left:auto;right:0;transform:none}'
    ].join('\n');
    document.head.appendChild(st);
  }

  function build() {
    if (built) return;
    built = true;
    injectStyle();
    kb = document.createElement('div');
    kb.id = 'askly-softkb'; kb.className = 'skb';
    kb.setAttribute('role', 'application'); kb.setAttribute('aria-label', 'Keyboard');
    var c = document.createElement('div'); c.className = 'skb-c';
    var inn = document.createElement('div'); inn.className = 'skb-in';
    Object.keys(LAYOUT).forEach(function (id) {
      var p = document.createElement('div'); p.className = 'skb-pane'; p.hidden = id !== 'a';
      LAYOUT[id].forEach(function (r) {
        var row = document.createElement('div'); row.className = 'skb-row';
        var nch = r.filter(function (t) { return !W[t]; }).length;
        r.forEach(function (t, i) {
          var el = document.createElement('div');
          if (t === '_') { el.className = 'skb-sg'; row.appendChild(el); return; }
          var sp = !!W[t];
          el.className = 'skb-k' + (sp ? ' skb-sp' : ' skb-ch') + (ICON[t] && t !== 'hide' ? ' skb-gl' : '');
          el.dataset.k = t;
          el.style.flex = W[t] || (nch === 5 ? 1.4 : 1);
          el.innerHTML = sp ? '<b>' + (ICON[t] || t) + '</b>' : '<b>' + t + '</b><i class="skb-pop">' + t + '</i>';
          if (!sp) { if (i === 0) el.classList.add('f'); if (i === r.length - 1) el.classList.add('l'); }
          if (t === '⇧') shiftEl = el;
          row.appendChild(el);
        });
        p.appendChild(row);
      });
      panes[id] = p; inn.appendChild(p);
    });
    c.appendChild(inn); kb.appendChild(c);
    document.body.appendChild(kb);   // body (NOT documentElement): body is position:relative, so it is the rail-confined containing block

    // Never let a tap on the keyboard steal focus from the field.
    kb.addEventListener('mousedown', function (e) { e.preventDefault(); });
    kb.addEventListener('touchstart', function (e) { e.preventDefault(); }, { passive: false });
    kb.addEventListener('contextmenu', function (e) { e.preventDefault(); });
    kb.addEventListener('pointerdown', onDown);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    window.addEventListener('pointermove', onMove);
  }

  // ───────────────────────── size + rail ────────────────────────────────────
  function avoidRail() {
    kb.style.width = ''; kb.style.left = '';
    var rail = document.getElementById('duoRail');
    if (!rail || getComputedStyle(rail).display === 'none') return;
    var r = kb.getBoundingClientRect(), rr = rail.getBoundingClientRect();
    if (!rr.width || !rr.height || rr.left >= r.right - .5 && rr.right <= r.left + .5) return;
    if (rr.left + rr.width / 2 >= r.left + r.width / 2) {          // rail on the right (the Duo/iPad layout)
      kb.style.width = Math.max(0, rr.left - r.left) + 'px';
    } else {                                                        // rail on the left
      kb.style.left = rr.right + 'px';
    }
  }
  function relayout() {
    if (!kb) return 0;
    avoidRail();
    var w = kb.getBoundingClientRect().width || document.body.clientWidth || innerWidth;
    var vv = window.visualViewport ? window.visualViewport.height : 1e9;
    var vh = Math.min(innerHeight, vv, document.documentElement.clientHeight || 1e9);
    var keys = Math.min(Math.max(Math.round(w * .42), 190), 340);
    keys = Math.max(Math.min(keys, Math.round(vh * .5)), 140);
    kb.style.setProperty('--skb-keys', keys + 'px');
    total = kb.offsetHeight;                                        // includes the bottom safe area
    return total;
  }
  function announce(reason) {
    var h = open ? total : 0, root = document.documentElement;
    root.style.setProperty('--askly-kb-h', h + 'px');
    root.classList.toggle('softkb-open', open);
    // async: the app's own focusin handlers (kbengine) must have registered the field first
    setTimeout(function () {
      window.dispatchEvent(new CustomEvent('askly-softkb', { detail: { open: open, height: h, reason: reason } }));
    }, 0);
  }

  // ───────────────────────── show / hide ────────────────────────────────────
  function show(el) {
    if (!active || hwMode) return;
    build(); clearTimeout(hideT);
    var was = open;
    open = true;
    relayout();
    kb.classList.add('open');
    enterLabel(el); autoCap(el);
    announce(was ? 'focus' : 'open');
  }
  function hide() {
    if (!open) return;
    open = false;
    if (kb) kb.classList.remove('open');
    announce('close');
  }

  document.addEventListener('focusin', function (e) {
    if (active && eligible(e.target)) show(e.target);
  }, true);
  document.addEventListener('focusout', function () {
    if (!active) return;
    clearTimeout(hideT);
    hideT = setTimeout(function () { if (!cur()) hide(); }, 60);
  }, true);

  // Hardware keyboard (Magic Keyboard etc.): the first real key press tucks the soft keyboard away.
  // Tapping a field again brings it back.
  document.addEventListener('keydown', function (e) {
    if (!active || !e.isTrusted || e.metaKey || e.ctrlKey || e.altKey || !cur()) return;
    if (e.key.length === 1 || e.key === 'Backspace' || e.key === 'Enter') { hwMode = true; hide(); }
  }, true);
  document.addEventListener('pointerdown', function (e) {
    if (!active || !hwMode) return;
    if (eligible(e.target)) { hwMode = false; setTimeout(function () { var el = cur(); if (el) show(el); }, 30); }
  }, true);

  // ───────────────────────── typing ─────────────────────────────────────────
  function codeOf(k) {
    if (k === ' ') return 'Space';
    if (k === 'Enter' || k === 'Backspace') return k;
    if (/^[a-z]$/i.test(k)) return 'Key' + k.toUpperCase();
    if (/^[0-9]$/.test(k)) return 'Digit' + k;
    return '';
  }
  function fireKey(el, type, key) {
    var kc = key === 'Enter' ? 13 : key === 'Backspace' ? 8 : key.length === 1 ? key.toUpperCase().charCodeAt(0) : 0;
    var ev;
    try {
      ev = new KeyboardEvent(type, { key: key, code: codeOf(key), keyCode: kc, which: kc,
        charCode: type === 'keypress' ? (key === 'Enter' ? 13 : key.charCodeAt(0)) : 0,
        shiftKey: shift > 0 && key.length === 1 && key !== key.toLowerCase(),
        bubbles: true, cancelable: true, composed: true });
    } catch (_) { return true; }
    return el.dispatchEvent(ev);                                   // false = the app called preventDefault()
  }
  function sel(el) { var s = null, e = null; try { s = el.selectionStart; e = el.selectionEnd; } catch (_) {} return { s: s, e: e }; }
  function insertRaw(el, text) {
    var ok = false;
    try { ok = document.execCommand('insertText', false, text); } catch (_) {}
    if (ok) return;
    var nl = text === '\n', type = nl ? 'insertLineBreak' : 'insertText';
    if (!el.dispatchEvent(new InputEvent('beforeinput', { inputType: type, data: nl ? null : text, bubbles: true, cancelable: true, composed: true }))) return;
    var i = sel(el), s = i.s == null ? el.value.length : i.s, e = i.e == null ? s : i.e;
    try { el.setRangeText(text, s, e, 'end'); } catch (_) { el.value = el.value.slice(0, s) + text + el.value.slice(e); }
    el.dispatchEvent(new InputEvent('input', { inputType: type, data: nl ? null : text, bubbles: true, composed: true }));
  }
  function typeText(text) {
    var el = cur(); if (!el) return;
    if (el.maxLength > 0) {                                        // maxlength is not enforced by script insertion
      var i = sel(el), selected = i.s == null ? 0 : i.e - i.s;
      if (el.value.length - selected >= el.maxLength) return;
    }
    if (!fireKey(el, 'keydown', text)) return;
    if (!fireKey(el, 'keypress', text)) return;
    insertRaw(el, text);
    fireKey(el, 'keyup', text);
    afterEdit(el);
  }
  function backspace() {
    var el = cur(); if (!el) return;
    if (!fireKey(el, 'keydown', 'Backspace')) return;
    var ok = false;
    try { ok = document.execCommand('delete'); } catch (_) {}
    if (!ok) {
      var i = sel(el), s = i.s == null ? el.value.length : i.s, e = i.e == null ? s : i.e;
      if (s === e && s > 0) { var c = el.value.charCodeAt(s - 1); s -= (c >= 0xDC00 && c <= 0xDFFF && s > 1) ? 2 : 1; }
      if (s !== e && el.dispatchEvent(new InputEvent('beforeinput', { inputType: 'deleteContentBackward', bubbles: true, cancelable: true, composed: true }))) {
        try { el.setRangeText('', s, e, 'end'); } catch (_) { el.value = el.value.slice(0, s) + el.value.slice(e); }
        el.dispatchEvent(new InputEvent('input', { inputType: 'deleteContentBackward', bubbles: true, composed: true }));
      }
    }
    fireKey(el, 'keyup', 'Backspace');
    afterEdit(el);
  }
  function enter() {
    var el = cur(); if (!el) return;
    if (!fireKey(el, 'keydown', 'Enter')) return;
    if (!fireKey(el, 'keypress', 'Enter')) return;                 // the app's login/forgot handlers listen on keypress
    if (el.tagName === 'TEXTAREA') insertRaw(el, '\n');
    else if (el.form && el.form.requestSubmit) { try { el.form.requestSubmit(); } catch (_) {} }
    fireKey(el, 'keyup', 'Enter');
    afterEdit(el);
  }
  function afterEdit(el) {
    var i = sel(el);
    if (i.s != null && i.s === el.value.length) {                  // keep the caret visible when typing at the end
      if (el.tagName === 'TEXTAREA') el.scrollTop = el.scrollHeight; else el.scrollLeft = el.scrollWidth;
    }
    autoCap(el);
  }

  // ───────────────────────── shift / auto-capitalise ────────────────────────
  function paint() {
    var up = shift > 0;
    panes.a.querySelectorAll('.skb-ch').forEach(function (k) {
      var ch = up ? k.dataset.k.toUpperCase() : k.dataset.k;
      k.firstChild.textContent = ch; k.lastChild.textContent = ch;
    });
    shiftEl.classList.toggle('on', up); shiftEl.classList.toggle('lock', shift === 2);
  }
  function autoCap(el) {
    if (!el || shift === 2 || !built) return;
    var ac = (el.getAttribute('autocapitalize') || '').toLowerCase(), ak = (el.getAttribute('autocomplete') || '').toLowerCase();
    var want = false;
    if (el.type !== 'password' && el.type !== 'email' && el.type !== 'url' && el.type !== 'number' && el.type !== 'tel' &&
        ac !== 'none' && ac !== 'off' && !/username|password|one-time/.test(ak)) {
      var i = sel(el), pos = i.s == null ? el.value.length : i.s, before = el.value.slice(0, pos);
      want = ac === 'words' ? (before === '' || /\s$/.test(before)) : (before === '' || /(?:[.!?]\s+|\n)$/.test(before));
    }
    var next = want ? 1 : 0;
    if (shift !== next) { shift = next; paint(); }
  }
  function enterLabel(el) {
    var hint = el && el.tagName === 'TEXTAREA' ? '' : ((el && el.enterKeyHint) || (el && el.getAttribute('enterkeyhint')) || '');
    var label = ENTER_LABEL[hint] || 'return';
    Object.keys(panes).forEach(function (id) {
      var k = panes[id].querySelector('[data-k="return"] b'); if (k) k.textContent = label;
    });
  }

  // ───────────────────────── key presses ────────────────────────────────────
  function press(k) {
    var t = k.dataset.k;
    if (t === '⇧') {
      var n = performance.now();
      shift = shift === 2 ? 0 : (shift === 1 && n - lastShiftTap < 350 ? 2 : (shift ? 0 : 1));
      lastShiftTap = n; paint(); return;
    }
    if (t === '⌫') { backspace(); return; }
    if (NAV[t]) { mode = NAV[t]; Object.keys(panes).forEach(function (id) { panes[id].hidden = id !== mode; }); return; }
    if (t === 'return') { enter(); return; }
    if (t === 'hide') { var el = document.activeElement; if (el && el.blur) el.blur(); hide(); return; }
    var ch = t === 'space' ? ' ' : (mode === 'a' && shift ? t.toUpperCase() : t);
    typeText(ch);
  }
  function onDown(e) {
    var k = e.target.closest ? e.target.closest('.skb-k') : null;
    if (!k) return;
    e.preventDefault();
    k.classList.add('d');
    var h = { k: k };
    held.set(e.pointerId, h);
    if (k.dataset.k === 'space') { h.sp = { x: e.clientX, glided: false }; return; }   // typed on release, unless it became a glide
    press(k);
    if (k.dataset.k === '⌫') h.t = setTimeout(function () { h.iv = setInterval(backspace, 45); }, 380);
  }
  function onUp(e) {
    var h = held.get(e.pointerId); if (!h) return;
    h.k.classList.remove('d'); clearTimeout(h.t); clearInterval(h.iv); held.delete(e.pointerId);
    if (h.sp && !h.sp.glided && e.type === 'pointerup') press(h.k);   // plain tap on space = a space
  }
  // Drag along the space bar = glide the caret left / right (the native glide does not exist with our keyboard).
  function onMove(e) {
    var h = held.get(e.pointerId); if (!h || !h.sp) return;
    var dx = e.clientX - h.sp.x;
    if (!h.sp.glided && Math.abs(dx) < 10) return;
    h.sp.glided = true;
    var n = Math.trunc(dx / 9);
    if (!n) return;
    h.sp.x += n * 9;
    var el = cur(); if (!el) return;
    var i = sel(el), p = i.e == null ? el.value.length : i.e;
    p = Math.max(0, Math.min(el.value.length, p + n));
    try { el.setSelectionRange(p, p); } catch (_) {}
    autoCap(el);
  }

  // ───────────────────────── activation + resize ────────────────────────────
  function refresh() {
    var on = wanted();
    if (on === active) return;
    active = on;
    var f = cur();                          // field that is focused right now, if any
    if (on) {
      eachField(tag);
      mo.observe(document.documentElement, { childList: true, subtree: true });
      // iOS reads inputmode when a field GETS focus: re-focus so the native keyboard
      // closes and ours opens (no native keyboard is involved, so no user gesture needed).
      if (f) { f.blur(); f.focus(); }
    } else {
      mo.disconnect();
      eachField(untag);
      hide();
      // Same rule in reverse: a field that was focused under inputmode="none" keeps
      // "no keyboard" until it is focused AGAIN. Blur it so the user's next tap (a real
      // gesture) focuses it fresh and iOS opens the native keyboard.
      if (f) f.blur();
    }
  }
  // Fold / window-resize events are not reliable on iPadOS and the Duo, so ALSO re-check at
  // the moment of every touch, before the field is focused (this listener runs before the
  // app's own touchstart focus handlers further down the file).
  ['pointerdown', 'touchstart'].forEach(function (t) {
    document.addEventListener(t, function (e) {
      refresh();
      if (!active) {
        var f = e.target && e.target.closest ? e.target.closest('input,textarea') : null;
        if (f) untag(f);
      }
    }, true);
  });
  var rzT = null;
  function onResize() {
    refresh();
    if (!active || !built) return;
    cancelAnimationFrame(rzT);
    rzT = requestAnimationFrame(function () {
      var prev = total; relayout();
      if (open && total !== prev) announce('resize');
    });
  }
  window.addEventListener('resize', onResize);
  window.addEventListener('orientationchange', onResize);
  window.addEventListener('askly-duo-change', onResize);
  if (window.visualViewport) window.visualViewport.addEventListener('resize', onResize);
  if (window.ResizeObserver) new ResizeObserver(onResize).observe(document.body);

  // ───────────────────────── public API ─────────────────────────────────────
  window.AsklySoftKB = {
    version: 1,
    active: function () { return active; },
    isOpen: function () { return open; },
    height: function () { return open ? total : 0; },                 // visible height right now
    fullHeight: function () { if (!active) return 0; build(); return relayout(); },   // height once shown
    show: function () { var el = cur(); if (el) show(el); },
    hide: hide,
    refresh: refresh
  };

  if (param('debug') === '1') {
    var dbg = document.createElement('div');
    dbg.style.cssText = 'position:absolute;left:6px;top:96px;z-index:2147483647;background:rgba(0,0,0,.85);color:#ff0;font:11px/1.35 monospace;padding:6px 8px;border-radius:6px;max-width:70vw;pointer-events:none;white-space:pre-wrap';
    setInterval(function () {
      if (!document.body) return;
      if (!dbg.isConnected) document.body.appendChild(dbg);
      var f = document.activeElement;
      dbg.textContent = 'softkb wanted=' + wanted() + ' active=' + active + ' open=' + open +
        '\nfoldedByViewport=' + looksFolded() + ' ipadUA=' + !!(Duo && Duo.isIPad()) + ' duo.isOpen=' + !!(Duo && Duo.isOpen()) +
        '\nviewport ' + innerWidth + 'x' + innerHeight + '  screen ' + screen.width + 'x' + screen.height +
        '\nfocus=' + (f && (f.id || f.tagName)) + ' inputmode=' + (f && f.getAttribute && f.getAttribute('inputmode')) +
        '\nvv.h=' + (window.visualViewport ? Math.round(window.visualViewport.height) : '-') + ' vv.top=' + (window.visualViewport ? Math.round(window.visualViewport.offsetTop * 10) / 10 : '-') +
        ' innerH=' + innerHeight + ' scrollY=' + Math.round(scrollY) + ' bodyTranslate=' + (document.body.style.translate || '0');
    }, 400);
  }

  refresh();
})();


// ============================================
// iOS Keyboard — Invisible Focus Hack (PADDING + OLDKL TRANSLATE)
// ============================================
// Elements with class "oldkl" use the original translateY method.
// Everything else uses the padding method.

const chatMessages = document.getElementById('chatMessages');
const messageInput = document.getElementById('messageInput');
const btmchat = document.getElementById('btmchat');

// Proxy override (?proxy=1 / ?proxy=0 / localStorage askly_proxy).
const PROXY_FLAG = (() => {
  try { return new URLSearchParams(location.search).get('proxy') || localStorage.getItem('askly_proxy'); } catch (_) { return null; }
})();
// Native Android wrapper: the app opens the keyboard OVER the web view (the view is NOT resized) and
// tells the page how tall it is (content.js sets window.AsklyNativeKB and fires 'askly-native-kb').
const NATIVE_KB = !!window.AsklyNativeKB;
let nativeKbPx = 0;   // keyboard height in CSS px as reported by the app

// ── FEW-MESSAGES FIX ──────────────────────────────────────────────────────
// #chatMessages is a flex column. When it only holds a few messages, the
// extra keyboard padding doesn't make the content overflow — flex simply
// SHRINKS the children to absorb it. scrollHeight then stays equal to
// clientHeight, so there is nothing to scroll and nothing to lift, and the
// last messages sit under the keyboard. Only once there are enough messages
// to hit their min-content size do they start overflowing (which is why it
// "works with enough messages in the DOM"). Forbid shrinking so padding
// always turns into real scrollable room.
(function injectKbEngineStyles() {
  const st = document.createElement('style');
  st.id = 'kbengine-styles';
  st.textContent = `
    /* SCROLL LOCK WITHOUT position:fixed (fixed breaks on some devices).
       html and body are exactly one viewport tall and clip everything, so the
       document has no scrollable overflow at all. Nothing for iOS to scroll when
       it tries to reveal the focused field. body is position:relative so it stays
       the containing block for the absolutely positioned soft keyboard. Only
       #chatMessages and other inner scrollers scroll. */
    ${window.AsklyNativeKB ? '' : `html { height: 100%; overflow: hidden; overscroll-behavior: none; }
    body { position: relative; width: 100%; height: 100%; margin: 0;
           overflow: hidden; overscroll-behavior: none; }`}
    #chatMessages { overflow-y: auto; overscroll-behavior-y: contain; padding-bottom: 0 !important; }
    #chatMessages > * { flex-shrink: 0 !important; }
    #chatMessages { overflow-anchor: none; }
    #btmchat { will-change: transform; }
    #btmchat::after { content: ''; position: absolute; left: 0; right: 0; top: 100%; height: var(--bar-fill, 0px);
      background: var(--ios-bar-bg); -webkit-backdrop-filter: var(--ios-bar-blur); backdrop-filter: var(--ios-bar-blur); pointer-events: none; }
    /* Bottom room is a REAL flex item, not padding. Padding on a flex scroll
       container is not reliably counted in scrollHeight (esp. WebKit), which
       is why short chats never got scroll room / lift. A pseudo-element item
       always counts, and doesn't disturb lastElementChild / insertBefore. */
    #chatMessages::after {
      content: '';
      display: block;
      flex: 0 0 auto;
      height: var(--kb-pad, 0px);
    }
  `;
  document.head.appendChild(st);
})();



// ── INVISIBLE FOCUS (ONE METHOD FOR TAPS *AND* PROGRAMMATIC FOCUS) ────────
// The tap path used to be the only one with the proper invisible-focus
// sequence; autofocus / el.focus() from code used a different trick (hold
// the field at opacity 0 for several hundred ms + pin the page to 0 every
// frame), which does not work on iOS 26+. Now every focus on an input or
// textarea goes through the SAME sequence the tap path uses:
//
//     opacity 0 (no transition)  →  focus()  →  next frame: fade back in
//
// Programmatic focus is routed here by wrapping HTMLElement.prototype.focus,
// so existing code that calls input.focus() (or autofocus handled by script)
// needs no changes. preventScroll stops iOS from scrolling the page to
// "reveal" the field, which is what the old guard was trying to undo.
let internalFocus = false;                       // true while WE call the native focus()
const nativeFocus = HTMLElement.prototype.focus;

function isTextField(el) {
  return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA');
}

function invisibleFocus(el, opts, fade = '0.50s') {
  el.style.opacity = '0';
  el.style.transition = 'none';
  internalFocus = true;
  try { nativeFocus.call(el, opts); } finally { internalFocus = false; }
  requestAnimationFrame(() => {
    el.style.transition = `opacity ${fade} ease`;
    el.style.opacity = '1';
  });
}

HTMLElement.prototype.focus = function (opts) {
  if (window.AsklyNativeKB) return nativeFocus.call(this, opts);   // Android app: plain focus
  // Chat input on iOS: the REAL focus always goes to the proxy at the top.
  if (!internalFocus && !proxySwitching && useProxy() && (this === messageInput || proxyEligible(this))) {
    if (!(proxyFocused() && target === this)) focusProxy(undefined, this);
    return;
  }
  // Our own calls, non-fields, and already-focused fields pass straight through.
  if (internalFocus || !isTextField(this) || document.activeElement === this) {
    return nativeFocus.call(this, opts);
  }
  // Programmatic focus → exactly like a tap.
  invisibleFocus(
    this,
    Object.assign({ preventScroll: true }, opts),
    this.id === 'messageInput' ? '0.50s' : '0.15s'
  );
};

// ── TOP PROXY INPUT (iOS) ─────────────────────────────────────────────────
// iOS scrolls/pans the page to "reveal" the focused field whenever the keyboard
// changes shape (emoji toggle, QuickType bar, ...). The chat input is at the
// bottom, so it is the one iOS keeps chasing. So on iOS the chat input is NEVER
// the focused element. A 1px invisible field pinned to the very TOP of the page
// (always visible → nothing for iOS to reveal) is ALWAYS the one that is focused
// and receives the typing. #messageInput becomes a mirror of it:
//
//   proxy 'input'     → value copied into #messageInput, 'input' event re-fired on it
//                       (so script.js autoGrow / send button / etc. keep working)
//   proxy keydown/up  → re-dispatched on #messageInput (Enter-to-send etc.)
//   messageInput.value = x (code) → copied into the proxy
//   tap on #messageInput → focus the proxy, put the caret where the finger landed
//   caret             → drawn by us (#kbCaret), because an unfocused field has none
//
// The proxy copies the chat input's keyboard traits so the keyboard is identical.
const IS_IOS = /iP(hone|ad|od)/.test(navigator.userAgent) ||
  (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
// Android browsers use the same top proxy as iOS.
// Override: ?proxy=0 turns it off, ?proxy=1 forces it on.
const IS_ANDROID = /Android/i.test(navigator.userAgent);
const USE_TOP_PROXY = PROXY_FLAG === '0' ? false : PROXY_FLAG === '1' ? true : (IS_IOS || (IS_ANDROID && !NATIVE_KB));
let proxyEl = null;               // the proxy currently in use (input or textarea)
let proxyIN = null, proxyTA = null;
let target = messageInput;       // the REAL field the proxy is currently standing in for (ANY input, not just chat)
let targetSeq = 0, proxySwitching = false, targetStartValue = '';
const useProxy = () => !!proxyEl && !skbActive();
const isProxy = (el) => !!el && (el === proxyIN || el === proxyTA);
const chatFocused = () => { const a = document.activeElement; return a === messageInput || (!!proxyEl && a === proxyEl && target === messageInput); };
const proxyFocused = () => !!proxyEl && document.activeElement === proxyEl;
const OK_FIELD = /^(text|password|search|url|tel|email|number)$/;
// Every text-like field goes through the top proxy. Add data-native-kb to a field to opt it out.
function proxyEligible(el) {
  if (!el || el.nodeType !== 1 || el.disabled || el.readOnly || isProxy(el)) return false;
  if (el.hasAttribute && el.hasAttribute('data-native-kb')) return false;
  if (el.tagName === 'TEXTAREA') return true;
  return el.tagName === 'INPUT' && OK_FIELD.test(el.type || 'text');
}
// Text as the field displays it (password fields show bullets, same length).
function tval(el) { const v = el.value; return el.type === 'password' ? '\u2022'.repeat(v.length) : v; }

let caretEl = null, measurerEl = null, caretRaf = null, caretKey = '';
// Virtual selection + iOS-style edit menu. The selection lives HERE (not in the proxy) so iOS
// never draws its own handles/highlight for the invisible proxy at the top of the page.
// Invariant while vSel is set: the proxy's real selection is collapsed at vSel.e.
let vSel = null, vSelApplied = false;
let selWrap = null, selInner = null, calloutEl = null, calloutShown = false, calloutKey = '';
// Selection handles (pins): hS = start, hE = end. vFocus = which end the view follows while it is dragged.
let hS = null, hE = null, hDrag = null, vFocus = 'e';
let lastTapAt = 0, lastTapX = 0, lastTapY = 0;

function copyOwnProp(el, name) {
  const proto = Object.getPrototypeOf(el);
  const d = Object.getOwnPropertyDescriptor(proto, name);
  return d;
}

const PROXY_ATTRS = ['autocomplete', 'autocorrect', 'autocapitalize', 'spellcheck', 'enterkeyhint', 'lang', 'dir', 'maxlength'];
// Point the proxy at a field: pick input/textarea, copy the keyboard traits (type, inputmode, ...).
function setTarget(el) {
  const p = el.tagName === 'TEXTAREA' ? proxyTA : proxyIN;
  PROXY_ATTRS.forEach(a => { if (el.hasAttribute(a)) p.setAttribute(a, el.getAttribute(a)); else p.removeAttribute(a); });
  const t = el.type;
  let im = el.dataset && el.dataset.skb ? (el.dataset.skbPrev || null) : el.getAttribute('inputmode');
  if (!im || im === 'none') im = t === 'email' ? 'email' : t === 'url' ? 'url' : t === 'tel' ? 'tel' : t === 'search' ? 'search' : t === 'number' ? 'decimal' : null;
  if (im) p.setAttribute('inputmode', im); else p.removeAttribute('inputmode');
  if (p.tagName === 'INPUT') p.type = t === 'password' ? 'password' : 'text';   // email/number have no selection API: text + inputmode instead
  if (t === 'email' || t === 'url' || t === 'password') {
    if (!p.hasAttribute('autocapitalize')) p.setAttribute('autocapitalize', 'none');
    if (!p.hasAttribute('autocorrect')) p.setAttribute('autocorrect', 'off');
    if (!p.hasAttribute('spellcheck')) p.setAttribute('spellcheck', 'false');
  }
  if (target !== el || proxyEl !== p) targetSeq++;
  target = el; proxyEl = p;
}

// A field's session ends: change/blur events (the real field never had focus, so it never fires them).
function endSession(prev, next) {
  if (!prev) return;
  prev.classList.remove('kb-focused');
  hideCaretUI();
  if (prev === messageInput) { onChatBlur(); return; }
  if (prev.value !== targetStartValue) prev.dispatchEvent(new Event('change', { bubbles: true }));
  prev.dispatchEvent(new Event('blur'));
  // moving to a field in the same container: keep the lift so it does not bounce
  if (!(next && next !== messageInput && resolveLiftContainer(next).container === activeOtherContainer)) dropOtherInput();
}

// Register a non-chat field for the keyboard lift (same logic the old focus handlers used).
function beginOther(el) {
  const rect = el.getBoundingClientRect();
  const kbNow = window.visualViewport ? (window.innerHeight - window.visualViewport.height) : 0;
  if (kbNow > 100) {
    otherInputKbHeight = kbNow;
    liftOtherInput(el, kbNow, rect);
  } else {
    const { container } = resolveLiftContainer(el);
    activeOtherInput = el; activeOtherContainer = container; activeOtherRect = rect;
  }
}

function focusProxy(pos, el) {
  el = el || messageInput;
  const prev = target, was = proxyFocused();
  if (was && prev !== el) endSession(prev, el);
  setTarget(el);
  hookMirror(el);
  syncProxyGeometry();
  vSel = null; vSelApplied = false; caretKey = '';
  proxyEl.value = el.value;
  targetStartValue = el.value;
  proxySwitching = true; internalFocus = true;
  try { nativeFocus.call(proxyEl, { preventScroll: true }); } finally { internalFocus = false; proxySwitching = false; }
  const i = pos == null ? proxyEl.value.length : pos;
  try { proxyEl.setSelectionRange(i, i); } catch (_) {}
  el.classList.add('kb-focused');
  if (el === messageInput) { if (!(was && prev === el)) onChatFocus(); }
  else { beginOther(el); if (!(was && prev === el)) el.dispatchEvent(new Event('focus')); }
  startCaretLoop();
}

function measurer() {
  if (measurerEl) return measurerEl;
  measurerEl = document.createElement('div');
  measurerEl.setAttribute('aria-hidden', 'true');
  document.body.appendChild(measurerEl);
  return measurerEl;
}

// Make the measurer lay text out exactly like the field does.
function styleMeasurer(m, el) {
  el = el || target;
  const cs = getComputedStyle(el);
  const multi = el.tagName === 'TEXTAREA';
  let css = 'position:absolute;visibility:hidden;pointer-events:none;opacity:1;top:0;left:-9999px;' +
    'overflow:hidden;box-sizing:border-box;border:0;margin:0;user-select:none;-webkit-user-select:none;' +
    '-webkit-text-size-adjust:100%;' +
    'white-space:' + (multi ? 'pre-wrap' : 'pre') + ';word-wrap:break-word;overflow-wrap:break-word;';
  ['fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'fontVariant', 'letterSpacing', 'wordSpacing',
    'textTransform', 'textIndent', 'lineHeight', 'tabSize', 'direction', 'textAlign',
    'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft'].forEach(p => {
    const dash = p.replace(/[A-Z]/g, c => '-' + c.toLowerCase());
    css += dash + ':' + cs[p] + ';';
  });
  css += 'width:' + el.clientWidth + 'px;';
  m.style.cssText = css;
  return cs;
}

function caretMetrics(pos) {
  const m = measurer();
  const cs = styleMeasurer(m);
  m.textContent = '';
  m.appendChild(document.createTextNode(tval(target).slice(0, pos)));
  const mark = document.createElement('span');
  mark.textContent = '​';
  m.appendChild(mark);
  const fs = parseFloat(cs.fontSize) || 16;
  const lh = parseFloat(cs.lineHeight) || fs * 1.2;
  return { x: mark.offsetLeft, y: mark.offsetTop, lh, fs, cs };
}

// ── PROXY GEOMETRY ────────────────────────────────────────────────────────
// iOS's native cursor glide (hold the space bar / two-finger drag) moves the caret by
// hit-testing the FIELD'S LAYOUT. A 1px-wide proxy wraps every character onto its own line
// and every x position lands in the same column, so the glide moved nothing sideways and
// our fake caret had nothing to follow. The proxy now copies the chat input's size, font,
// padding and wrapping (still invisible, still pinned to the top, still pointer-events:none),
// so the glide moves the real caret exactly like in the visible field, and updateCaret()
// (which already polls the proxy's selection every frame) mirrors it.
let proxyGeo = '';
function syncProxyGeometry() {
  if (!proxyEl || !target.isConnected) return;
  const cs = getComputedStyle(target);
  const w = Math.round(target.clientWidth), h = Math.round(target.clientHeight);
  if (!w || !h) return;
  const multi = target.tagName === 'TEXTAREA';
  const fs = Math.max(16, parseFloat(cs.fontSize) || 16);   // < 16px makes iOS zoom the page
  const geo = [proxyEl.id, targetSeq, w, h, fs, cs.fontFamily, cs.fontWeight, cs.letterSpacing, cs.lineHeight, cs.textAlign,
    cs.paddingTop, cs.paddingRight, cs.paddingBottom, cs.paddingLeft, multi].join('|');
  if (geo === proxyGeo) return;            // never rewrite the style while a glide is running
  proxyGeo = geo;
  proxyEl.style.cssText =
    'position:absolute;top:0;left:0;margin:0;border:0;box-sizing:border-box;opacity:0;pointer-events:none;' +
    'color:transparent;background:transparent;caret-color:transparent;resize:none;overflow:hidden;' +
    '-webkit-text-size-adjust:100%;overflow-wrap:break-word;' +
    'width:' + Math.min(w, document.body.clientWidth || w) + 'px;height:' + h + 'px;font-family:' + cs.fontFamily + ';font-size:' + fs + 'px;' +
    'font-weight:' + cs.fontWeight + ';letter-spacing:' + cs.letterSpacing + ';line-height:' + cs.lineHeight + ';' +
    'text-align:' + cs.textAlign + ';padding:' + cs.paddingTop + ' ' + cs.paddingRight + ' ' + cs.paddingBottom + ' ' + cs.paddingLeft + ';' +
    'white-space:' + (multi ? 'pre-wrap' : 'pre') + ';';
}

// ── CARET + SELECTION OVERLAY ─────────────────────────────────────────────
function ensureCaretEl() {
  if (caretEl) return;
  const st = document.createElement('style');
  st.textContent =
    '@keyframes kbcaret{0%,49%{opacity:1}50%,100%{opacity:0}}' +
    '#kbCallout{position:absolute;z-index:2147483647;display:none;background:#2c2c2e;color:#fff;border-radius:10px;' +
    'box-shadow:0 4px 18px rgba(0,0,0,.38);font:500 15px/1 -apple-system,"SF Pro Text",system-ui,sans-serif;white-space:nowrap;' +
    'user-select:none;-webkit-user-select:none;-webkit-touch-callout:none;touch-action:manipulation;-webkit-tap-highlight-color:transparent;--ax:50%}' +
    'body.light-mode #kbCallout{background:#fff;color:#000;box-shadow:0 4px 18px rgba(0,0,0,.22)}' +
    '#kbCallout .kbc-b{display:inline-block;padding:11px 15px;border-radius:10px}' +
    '#kbCallout .kbc-b+.kbc-b{box-shadow:inset 1px 0 0 rgba(128,128,128,.28);border-top-left-radius:0;border-bottom-left-radius:0}' +
    '#kbCallout .kbc-b.p{background:rgba(128,128,128,.28)}' +
    '#kbCallout::after{content:"";position:absolute;left:var(--ax);bottom:-5px;width:12px;height:12px;background:inherit;' +
    'transform:translateX(-50%) rotate(45deg);border-radius:2px}' +
    '#kbCallout.below::after{bottom:auto;top:-5px}' +
    '.kbh{position:absolute;width:32px;display:none;z-index:2147483646;pointer-events:auto;touch-action:none;' +
    'user-select:none;-webkit-user-select:none;-webkit-touch-callout:none;-webkit-tap-highlight-color:transparent}' +
    '.kbh::before{content:"";position:absolute;left:15px;width:2px;background:var(--hc,#0a84ff)}' +
    '.kbh::after{content:"";position:absolute;left:10px;width:12px;height:12px;border-radius:50%;background:var(--hc,#0a84ff)}' +
    '.kbh.e::before{top:0;bottom:14px}.kbh.e::after{bottom:2px}' +
    '.kbh.s::before{top:14px;bottom:0}.kbh.s::after{top:2px}';
  document.head.appendChild(st);

  caretEl = document.createElement('div');
  caretEl.id = 'kbCaret';
  caretEl.setAttribute('aria-hidden', 'true');
  caretEl.style.cssText = 'position:absolute;width:2px;border-radius:1px;pointer-events:none;z-index:2147483646;display:none;';
  document.body.appendChild(caretEl);

  // Selection highlight: a clipped box over the chat input's content area; the rects inside
  // are in content coordinates and the inner layer is shifted by the input's scroll.
  selWrap = document.createElement('div');
  selWrap.id = 'kbSel';
  selWrap.setAttribute('aria-hidden', 'true');
  selWrap.style.cssText = 'position:absolute;overflow:hidden;pointer-events:none;z-index:2147483645;opacity:.28;display:none;';
  selInner = document.createElement('div');
  selInner.style.cssText = 'position:absolute;left:0;top:0;';
  selWrap.appendChild(selInner);
  document.body.appendChild(selWrap);

  // Edit menu. Never takes focus from the proxy, so the keyboard stays up.
  calloutEl = document.createElement('div');
  calloutEl.id = 'kbCallout';
  calloutEl.setAttribute('role', 'menu');
  ['touchstart', 'mousedown', 'contextmenu'].forEach(t =>
    calloutEl.addEventListener(t, (e) => {
      e.preventDefault();
      const b = e.target.closest && e.target.closest('.kbc-b');
      if (b && t !== 'contextmenu') b.classList.add('p');
    }, { passive: false }));
  ['pointerup', 'pointercancel', 'touchend', 'mouseup'].forEach(t =>
    calloutEl.addEventListener(t, () => {
      Array.prototype.forEach.call(calloutEl.querySelectorAll('.p'), b => b.classList.remove('p'));
    }));
  calloutEl.addEventListener('pointerup', (e) => {
    const b = e.target.closest && e.target.closest('.kbc-b');
    if (b) calloutAct(b.dataset.act);
  });
  document.body.appendChild(calloutEl);

  hS = makeHandle('s'); hE = makeHandle('e');
}

// ── SELECTION HANDLES ─────────────────────────────────────────────────────
function makeHandle(which) {
  const h = document.createElement('div');
  h.className = 'kbh ' + which;
  h.setAttribute('aria-hidden', 'true');
  h.addEventListener('touchstart', (e) => {
    e.preventDefault();                       // never steal focus from the proxy (keyboard stays up)
    e.stopPropagation();
    if (!vSel || !proxyFocused() || e.touches.length !== 1) return;
    const t0 = e.touches[0], hr = h.getBoundingClientRect();
    const lh = hr.height - 14;
    const cy = which === 'e' ? hr.top + lh / 2 : hr.top + 14 + lh / 2;
    hideCallout();
    hDrag = { which: which, anchor: which === 's' ? vSel.e : vSel.s, dx: t0.clientX - (hr.left + 16), dy: t0.clientY - cy,
              fx: t0.clientX, fy: t0.clientY, dirty: true, idx: null, raf: null };
    hDrag.raf = requestAnimationFrame(handleFrame);
  }, { passive: false });
  h.addEventListener('touchmove', (e) => {
    if (!hDrag) return;
    e.preventDefault();
    const t0 = e.touches[0]; if (!t0) return;
    if (hDrag.fx !== t0.clientX || hDrag.fy !== t0.clientY) hDrag.dirty = true;
    hDrag.fx = t0.clientX; hDrag.fy = t0.clientY;
    if (!hDrag.raf) hDrag.raf = requestAnimationFrame(handleFrame);
  }, { passive: false });
  const end = (e) => {
    if (!hDrag) return;
    if (e.cancelable) e.preventDefault();
    handleFrame(true);                        // apply the last finger position, then stop
    hDrag = null;
    if (vSel && proxyFocused()) showCallout();
  };
  h.addEventListener('touchend', end, { passive: false });
  h.addEventListener('touchcancel', end, { passive: false });
  document.body.appendChild(h);
  return h;
}

// Scrolls a field when the finger is at / past its edge (never because a short field is "all edge").
// Speed grows with the overshoot; returns true only if the field really scrolled.
function autoScrollField(f, x, y, r) {
  if (f.tagName === 'TEXTAREA') {
    const E = Math.min(10, r.height * 0.15), before = f.scrollTop;
    if (y < r.top + E) f.scrollTop -= Math.min(24, 2 + (r.top + E - y) * 0.25);
    else if (y > r.bottom - E) f.scrollTop += Math.min(24, 2 + (y - (r.bottom - E)) * 0.25);
    return f.scrollTop !== before;
  }
  const E = Math.min(14, r.width * 0.1), before = f.scrollLeft;
  if (x < r.left + E) f.scrollLeft -= Math.min(24, 2 + (r.left + E - x) * 0.25);
  else if (x > r.right - E) f.scrollLeft += Math.min(24, 2 + (x - (r.right - E)) * 0.25);
  return f.scrollLeft !== before;
}

// One frame of a handle drag. The finger moves the dragged end of the selection; the other end stays put
// (the ends may cross). The handle's grab offset keeps the line, not the knob, under the hit-test.
function handleFrame(final) {
  const d = hDrag; if (!d) return;
  d.raf = null;
  if (!proxyFocused() || !vSel) return;
  const f = target, r = f.getBoundingClientRect();
  const scrolled = autoScrollField(f, d.fx, d.fy, r);
  if (scrolled || d.dirty || d.idx == null) {
    d.dirty = false;
    const cx = Math.max(r.left + 1, Math.min(r.right - 1, d.fx - d.dx));
    const cy = Math.max(r.top + 1, Math.min(r.bottom - 1, d.fy - d.dy));
    const idx = indexFromPoint(cx, cy, f, d.idx);
    d.idx = idx;
    if (idx !== d.anchor) {
      const s0 = Math.min(idx, d.anchor), e0 = Math.max(idx, d.anchor), fo = idx < d.anchor ? 's' : 'e';
      if (vSel.s !== s0 || vSel.e !== e0 || vFocus !== fo) setVSel(s0, e0, fo);
    }
  }
  if (final !== true) d.raf = requestAnimationFrame(handleFrame);
}

function placeHandle(h, which, x, y, lh, r, br, col) {
  const ok = hDrag || (x >= r.left - br.left - 2 && x <= r.right - br.left + 2 &&
                       y >= r.top - br.top - 2 && y + lh <= r.bottom - br.top + 2);
  if (!ok) { h.style.display = 'none'; return; }
  h.style.display = 'block';
  h.style.setProperty('--hc', col);
  h.style.left = Math.round(x - 16) + 'px';
  h.style.height = Math.round(lh + 14) + 'px';
  h.style.top = Math.round(which === 'e' ? y : y - 14) + 'px';
}

function hideCaretUI() {
  if (caretEl) caretEl.style.display = 'none';
  if (selWrap) selWrap.style.display = 'none';
  if (hS) hS.style.display = 'none';
  if (hE) hE.style.display = 'none';
  hDrag = null;
  vSel = null; vSelApplied = false;
  hideCallout();
}

function selectionRects(s, e) {
  const m = measurer();
  styleMeasurer(m);
  m.textContent = tval(target);
  const tn = m.firstChild;
  if (!tn || s >= e) return [];
  const rg = document.createRange();
  rg.setStart(tn, Math.min(s, tn.length));
  rg.setEnd(tn, Math.min(e, tn.length));
  const mr = m.getBoundingClientRect();
  const out = [];
  Array.prototype.forEach.call(rg.getClientRects(), q => {
    if (q.width > 0.5 && q.height > 0.5) out.push({ x: q.left - mr.left, y: q.top - mr.top, w: q.width, h: q.height });
  });
  return out;
}

function updateCaret() {
  if (!proxyFocused() || !target.isConnected) { hideCaretUI(); return; }
  ensureCaretEl();
  const len = proxyEl.value.length;
  // The virtual selection only survives while the real caret sits still at its end. A glide, a
  // programmatic change or a shorter value means the selection is stale.
  if (vSel && (vSel.e > len || (!vSelApplied && (proxyEl.selectionStart !== vSel.e || proxyEl.selectionEnd !== vSel.e)))) {
    vSel = null; caretKey = '';
  }
  // Where the caret is. This is the REAL one: the proxy's selection, which is what the native glide moves.
  const sEnd = proxyEl.selectionEnd == null ? len : proxyEl.selectionEnd;
  const sStart = proxyEl.selectionStart == null ? sEnd : proxyEl.selectionStart;
  const back = proxyEl.selectionDirection === 'backward';
  const pos = vSel ? (vFocus === 's' ? vSel.s : vSel.e) : (sStart !== sEnd ? (back ? sStart : sEnd) : sEnd);
  const w = target.clientWidth;
  // The field's padding / text layout is part of the key: when the app changes it (the sticker icon
  // hides while typing and comes back when the field is empty, with or without a transition) the caret
  // is measured again, so it always sits inside the field's current padding.
  const lcs = getComputedStyle(target);
  const key = (vSel ? vSel.s + '-' + vSel.e + vFocus : '') + '|' + pos + '|' + target.value.length + '|' + w + '|' + proxyEl.value + '|' +
    lcs.paddingLeft + lcs.paddingRight + lcs.paddingTop + lcs.paddingBottom + lcs.textIndent + lcs.fontSize + lcs.lineHeight + lcs.textAlign;
  if (key !== caretKey) {
    caretKey = key;
    syncProxyGeometry();
    const c = caretMetrics(pos);
    updateCaret._c = c;
    // Keep the caret inside the visible part of a scrolled (multi-line) chat input.
    const padT = parseFloat(c.cs.paddingTop) || 0, padB = parseFloat(c.cs.paddingBottom) || 0;
    if (target.tagName === 'TEXTAREA') {
      if (c.y < target.scrollTop) target.scrollTop = Math.max(0, c.y - padT);
      else if (c.y + c.lh > target.scrollTop + target.clientHeight) {
        target.scrollTop = c.y + c.lh - target.clientHeight + padB;
      }
    } else {
      // single-line field: keep the caret inside the visible width
      const padL = parseFloat(c.cs.paddingLeft) || 0, padR = parseFloat(c.cs.paddingRight) || 0, vw = target.clientWidth;
      if (c.x < target.scrollLeft) target.scrollLeft = Math.max(0, c.x - padL);
      else if (c.x + 2 > target.scrollLeft + vw - padR) target.scrollLeft = c.x + 2 - vw + padR;
    }
    // Typing / gliding = solid caret, then blink again.
    caretEl.style.animation = 'none'; void caretEl.offsetWidth;
    caretEl.style.animation = 'kbcaret 1s steps(1) infinite';
    // Selection rects (content coordinates), rebuilt only when something changed.
    updateCaret._rects = vSel ? selectionRects(vSel.s, vSel.e) : [];
    selInner.textContent = '';
    const cs0 = getComputedStyle(target);
    const col = (cs0.caretColor && cs0.caretColor !== 'auto') ? cs0.caretColor : '#0a84ff';
    updateCaret._rects.forEach(q => {
      const d = document.createElement('div');
      d.style.cssText = 'position:absolute;left:' + q.x + 'px;top:' + q.y + 'px;width:' + q.w + 'px;height:' + q.h + 'px;background:' + col + ';';
      selInner.appendChild(d);
    });
  }
  const c = updateCaret._c;
  if (!c) return;
  const r = target.getBoundingClientRect();
  const br = document.body.getBoundingClientRect();
  const ch = Math.min(c.lh, c.fs * 1.25);
  // A single-line input centres its text line vertically in the box; the measurer lays it out from the
  // top. Shift everything (caret, selection, pins, menu anchor) by the same amount so they sit on the text.
  const vOff = target.tagName === 'TEXTAREA' ? 0 :
    Math.max(0, (target.clientHeight - (parseFloat(lcs.paddingTop) || 0) - (parseFloat(lcs.paddingBottom) || 0) - c.lh) / 2);
  const baseX = r.left - br.left + target.clientLeft - target.scrollLeft;
  const baseY = r.top - br.top + target.clientTop - target.scrollTop + vOff;
  const top = r.top - br.top + target.clientTop + c.y - target.scrollTop + vOff + (c.lh - ch) / 2;
  const inView = r.width > 0 && top >= r.top - br.top - 1 && top + ch <= r.bottom - br.top + 1;
  const cs = getComputedStyle(target);
  caretEl.style.display = (inView && !vSel) ? 'block' : 'none';
  caretEl.style.left = (baseX + c.x) + 'px';
  caretEl.style.top = top + 'px';
  caretEl.style.height = ch + 'px';
  caretEl.style.background = (cs.caretColor && cs.caretColor !== 'auto') ? cs.caretColor : cs.color;

  // Selection highlight follows the input's box and scroll.
  if (vSel && r.width > 0) {
    selWrap.style.display = 'block';
    selWrap.style.left = (r.left - br.left + target.clientLeft) + 'px';
    selWrap.style.top = (r.top - br.top + target.clientTop) + 'px';
    selWrap.style.width = target.clientWidth + 'px';
    selWrap.style.height = target.clientHeight + 'px';
    selInner.style.transform = 'translate(' + (-target.scrollLeft) + 'px,' + (vOff - target.scrollTop) + 'px)';
  } else {
    selWrap.style.display = 'none';
  }

  // Selection handles at both ends of the highlight.
  const rects0 = updateCaret._rects || [];
  if (vSel && r.width > 0 && rects0.length) {
    const ys = rects0.map(q => q.y), minY0 = Math.min.apply(null, ys), maxY0 = Math.max.apply(null, ys);
    const firstL = rects0.filter(q => Math.abs(q.y - minY0) < 2), lastL = rects0.filter(q => Math.abs(q.y - maxY0) < 2);
    const a0 = firstL.reduce((m, q) => q.x < m.x ? q : m);
    const b0 = lastL.reduce((m, q) => (q.x + q.w) > (m.x + m.w) ? q : m);
    const hcol = (cs.caretColor && cs.caretColor !== 'auto') ? cs.caretColor : '#0a84ff';
    placeHandle(hS, 's', baseX + a0.x, baseY + a0.y, a0.h, r, br, hcol);
    placeHandle(hE, 'e', baseX + b0.x + b0.w, baseY + b0.y, b0.h, r, br, hcol);
  } else {
    if (hS) hS.style.display = 'none';
    if (hE) hE.style.display = 'none';
  }

  // Edit menu: hides itself the moment the caret / text / selection changes (like iOS).
  if (calloutShown) {
    if (calloutStateKey() !== calloutKey) { hideCallout(); return; }
    let a;
    const rs = updateCaret._rects || [];
    if (vSel && rs.length) {
      const minY = Math.min.apply(null, rs.map(q => q.y)), maxY = Math.max.apply(null, rs.map(q => q.y + q.h));
      const first = rs.filter(q => Math.abs(q.y - minY) < 2);
      const x0 = Math.min.apply(null, first.map(q => q.x)), x1 = Math.max.apply(null, first.map(q => q.x + q.w));
      const lo = r.top - br.top, hi = r.bottom - br.top;
      a = { x: baseX + (x0 + x1) / 2, top: Math.max(lo, baseY + minY), bottom: Math.min(hi, baseY + maxY) };
    } else {
      a = { x: baseX + c.x, top: top, bottom: top + ch };
    }
    placeCallout(a);
  }
}

// ── EDIT MENU (Select / Select All / Cut / Copy / Paste) ──────────────────
let cachedSafeTop = null;
function safeTop() {
  if (cachedSafeTop !== null) return cachedSafeTop;
  const d = document.createElement('div');
  d.style.paddingTop = 'env(safe-area-inset-top)';
  document.body.appendChild(d);
  cachedSafeTop = parseFloat(getComputedStyle(d).paddingTop) || 0;
  document.body.removeChild(d);
  return cachedSafeTop;
}
function calloutStateKey() {
  return (vSel ? vSel.s + '-' + vSel.e : '') + '|' + proxyEl.selectionStart + '|' + proxyEl.selectionEnd + '|' + proxyEl.value;
}
function renderCallout() {
  const v = proxyEl.value;
  let items;
  if (vSel) {
    items = [['cut', 'Cut'], ['copy', 'Copy'], ['paste', 'Paste']];
    if (!(vSel.s === 0 && vSel.e === v.length)) items.push(['all', 'Select All']);
  } else if (v.length) {
    items = [['select', 'Select'], ['all', 'Select All'], ['paste', 'Paste']];
  } else {
    items = [['paste', 'Paste']];
  }
  calloutEl.innerHTML = items.map(i => '<div class="kbc-b" data-act="' + i[0] + '">' + i[1] + '</div>').join('');
}
function showCallout() {
  if (!proxyEl || !proxyFocused()) return;
  ensureCaretEl();
  renderCallout();
  calloutShown = true;
  calloutKey = calloutStateKey();
  calloutEl.style.display = 'block';
  caretKey = '';
  updateCaret();
}
function hideCallout() {
  calloutShown = false;
  if (calloutEl) calloutEl.style.display = 'none';
}
function placeCallout(a) {
  const bw = document.body.clientWidth;
  const w = calloutEl.offsetWidth, h = calloutEl.offsetHeight;
  let left = Math.round(a.x - w / 2);
  left = Math.max(6, Math.min(bw - w - 6, left));
  let top = a.top - h - 10, below = false;
  if (top < safeTop() + 6) { top = a.bottom + 10; below = true; }   // no room above: drop below the line
  calloutEl.classList.toggle('below', below);
  calloutEl.style.setProperty('--ax', Math.max(16, Math.min(w - 16, a.x - left)) + 'px');
  calloutEl.style.left = left + 'px';
  calloutEl.style.top = Math.round(top) + 'px';
}

function wordRangeAt(v, i) {
  const isW = ch => !!ch && /[\p{L}\p{N}_'’]/u.test(ch);
  let j = i;
  if (!isW(v[j - 1]) && !isW(v[j])) { while (j > 0 && !isW(v[j - 1])) j--; }   // between words: take the one before
  let a = j, b = j;
  while (a > 0 && isW(v[a - 1])) a--;
  while (b < v.length && isW(v[b])) b++;
  return [a, b];
}
function setVSel(s, e, focus) {
  if (s >= e) return;
  vSel = { s: s, e: e }; vSelApplied = false; vFocus = focus || 'e';
  try { proxyEl.setSelectionRange(e, e); } catch (_) {}
  caretKey = '';
}
function replaceRange(s, e, text) {
  try { proxyEl.setRangeText(text, s, e, 'end'); }
  catch (_) { proxyEl.value = proxyEl.value.slice(0, s) + text + proxyEl.value.slice(e); }
  proxyEl.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true, inputType: text ? 'insertFromPaste' : 'deleteByCut', data: text || null }));
}
async function writeClip(text, s, e) {
  try { await navigator.clipboard.writeText(text); return true; } catch (_) {}
  // Fallback: borrow the proxy's real selection for an instant, then collapse it again.
  try {
    const keep = proxyEl.selectionEnd;
    proxyEl.setSelectionRange(s, e);
    const ok = document.execCommand('copy');
    proxyEl.setSelectionRange(keep, keep);
    return ok;
  } catch (_) { return false; }
}
async function calloutAct(act) {
  if (!proxyEl) return;
  const v = proxyEl.value;
  const s = vSel ? vSel.s : proxyEl.selectionStart, e = vSel ? vSel.e : proxyEl.selectionEnd;
  if (act === 'select') {
    const r = wordRangeAt(v, e);
    if (r[0] === r[1]) setVSel(0, v.length); else setVSel(r[0], r[1]);
    showCallout(); return;
  }
  if (act === 'all') { setVSel(0, v.length); showCallout(); return; }
  if (act === 'copy') {
    hideCallout();
    await writeClip(v.slice(s, e), s, e);
    return;
  }
  if (act === 'cut') {
    hideCallout();
    const ok = await writeClip(v.slice(s, e), s, e);
    if (ok && s < e) replaceRange(s, e, '');
    return;
  }
  if (act === 'paste') {
    hideCallout();
    let text = '';
    // iOS shows its own one-tap "Paste" confirmation here the first time; that is a system rule.
    try { text = await navigator.clipboard.readText(); } catch (_) { return; }
    if (!text) return;
    if (target.tagName !== 'TEXTAREA') text = text.replace(/\r?\n/g, ' ');
    const a = vSel ? vSel.s : proxyEl.selectionStart, b = vSel ? vSel.e : proxyEl.selectionEnd;
    vSel = null; vSelApplied = false;
    replaceRange(a, b, text);
  }
}

// A tap inside the chat input while the keyboard is already up. Tapping the caret (or inside the
// selection) toggles the edit menu; tapping anywhere else just moves the caret.
function tapAt(x, y) {
  const idx = indexFromPoint(x, y);
  // Double tap = select the word under the finger (handles appear, edit menu opens).
  const now = performance.now();
  const dbl = now - lastTapAt < 380 && Math.hypot(x - lastTapX, y - lastTapY) < 30;
  lastTapAt = dbl ? 0 : now; lastTapX = x; lastTapY = y;
  if (dbl) {
    const w = wordRangeAt(proxyEl.value, idx);
    if (w[0] !== w[1]) { setVSel(w[0], w[1]); showCallout(); return; }
  }
  const hit = vSel ? (idx >= vSel.s && idx <= vSel.e)
                   : (proxyEl.selectionStart === idx && proxyEl.selectionEnd === idx);
  if (hit) { if (calloutShown) hideCallout(); else showCallout(); return; }
  hideCallout();
  vSel = null; vSelApplied = false;
  setProxyCaret(idx);
}

function startCaretLoop() {
  if (caretRaf) return;
  const loop = () => {
    caretRaf = null;
    updateCaret();
    if (proxyFocused()) caretRaf = requestAnimationFrame(loop);
  };
  caretRaf = requestAnimationFrame(loop);
}

// Which character index is under a screen point of a field. Pure geometry: the text is laid out in
// the measurer and the per-character boxes are searched (line by y, then character by x). The old
// document.caretRangeFromPoint() hit-test could land on the measurer's padding / empty area and
// hand back 0 or the end of the text, which is what made the caret leap away mid-drag.
function indexByRects(cx, cy, el, val) {
  const m = measurer();
  styleMeasurer(m, el);
  m.textContent = val;
  const tn = m.firstChild;
  if (!tn) return null;
  const n = tn.length;
  if (!n) return 0;
  const r = el.getBoundingClientRect();
  const mr = m.getBoundingClientRect();
  const xr = cx - (r.left + el.clientLeft) + el.scrollLeft;
  const yr = cy - (r.top + el.clientTop) + el.scrollTop;
  const rg = document.createRange();
  const crect = (i) => {
    rg.setStart(tn, i); rg.setEnd(tn, i + 1);
    const rs = rg.getClientRects();
    for (let k = 0; k < rs.length; k++) if (rs[k].height > 0) return rs[k];
    return null;
  };
  const near = (i) => {                      // box of char i, or of the closest char before it that has one
    for (let j = i; j >= 0 && j > i - 8; j--) { const q = crect(j); if (q) return q; }
    return null;
  };
  const bottomOf = (i) => { const q = near(i); return q ? q.bottom - mr.top : -1e9; };
  const firstBelow = (lo, hi, y) => {        // first i in [lo, hi) whose bottom is below y, else hi
    while (lo < hi) { const mid = (lo + hi) >> 1; if (bottomOf(mid) > y) hi = mid; else lo = mid + 1; }
    return lo;
  };
  let a = 0, end = n;
  if (el.tagName === 'TEXTAREA') {
    let i = firstBelow(0, n, yr);
    if (i >= n) i = n - 1;
    const q = near(i);
    if (q) {
      const top = q.top - mr.top, bot = q.bottom - mr.top;
      a = firstBelow(0, i + 1, top + 1);
      end = firstBelow(i, n, bot + 1);
    }
  }
  let lo = a, hi = end;                      // first char on the line whose middle is right of the finger
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    const q = near(mid);
    if (q && (q.left - mr.left) + q.width / 2 > xr) hi = mid; else lo = mid + 1;
  }
  let idx = lo;
  if (end < n && end > a && /\s/.test(val[end - 1])) idx = Math.min(idx, end - 1);   // before a wrap-space / newline
  if (idx > 0 && idx < n) {                  // never between the halves of an emoji
    const c0 = val.charCodeAt(idx - 1), c1 = val.charCodeAt(idx);
    if (c0 >= 0xD800 && c0 <= 0xDBFF && c1 >= 0xDC00 && c1 <= 0xDFFF) idx--;
  }
  return Math.max(0, Math.min(n, idx));
}

// Which character index is under a screen point of a field (for taps).
function indexFromPoint(cx, cy, el, fb) {
  el = el || target;
  const val = tval(el);
  if (!val) return 0;
  try {
    const g = indexByRects(cx, cy, el, val);
    if (g != null) { indexFromPoint.hit = true; return g; }
  } catch (_) {}
  let idx = fb == null ? val.length : fb;   // fb: caret to keep when the hit-test misses (drag)
  try {
    const m = measurer();
    styleMeasurer(m, el);
    m.textContent = val;
    const r = el.getBoundingClientRect();
    const br = document.body.getBoundingClientRect();
    m.style.left = (r.left - br.left + el.clientLeft) + 'px';
    m.style.top = (r.top - br.top + el.clientTop) + 'px';
    m.style.height = el.clientHeight + 'px';
    m.style.visibility = 'visible';
    m.style.opacity = '0';
    m.style.pointerEvents = 'auto';
    m.style.zIndex = '2147483647';
    m.scrollTop = el.scrollTop;
    m.scrollLeft = el.scrollLeft;
    const rg = document.caretRangeFromPoint && document.caretRangeFromPoint(cx, cy);
    if (rg && m.contains(rg.startContainer)) {
      idx = rg.startContainer === m ? (rg.startOffset > 0 ? val.length : 0) : rg.startOffset;
      indexFromPoint.hit = true;
    } else indexFromPoint.hit = false;
    m.style.visibility = 'hidden';
    m.style.pointerEvents = 'none';
    m.style.left = '-9999px';
  } catch (_) {}
  return Math.max(0, Math.min(val.length, idx));
}

function setProxyCaret(i) {
  try { proxyEl.setSelectionRange(i, i); } catch (_) {}
  caretKey = '';
  updateCaret();
}

// code → mirror hooks, installed on a field the first time the proxy stands in for it:
// anything that sets field.value / selection reaches the proxy too.
function hookMirror(el) {
  if (el.__kbHook) return;
  el.__kbHook = true;
  const own = Object.getOwnPropertyDescriptor(el, 'value') || copyOwnProp(el, 'value');   // chains with any framework tracker
  Object.defineProperty(el, 'value', {
    configurable: true,
    get() { return own.get.call(this); },
    set(v) {
      own.set.call(this, v);
      if (proxyFocused() && target === this) { proxyEl.value = own.get.call(this); caretKey = ''; vSel = null; vSelApplied = false; }
    }
  });
  ['selectionStart', 'selectionEnd'].forEach(k => {
    const d = copyOwnProp(el, k);
    if (!d) return;
    Object.defineProperty(el, k, {
      configurable: true,
      get() { return (proxyFocused() && target === this) ? proxyEl[k] : d.get.call(this); },
      set(v) {
        if (proxyFocused() && target === this) { try { proxyEl[k] = v; } catch (_) {} caretKey = ''; }
        try { d.set.call(this, v); } catch (_) {}
      }
    });
  });
  const nativeSSR = el.setSelectionRange;
  el.setSelectionRange = function (a, b, c) {
    if (proxyFocused() && target === this) { proxyEl.setSelectionRange(a, b, c); caretKey = ''; return; }
    try { return nativeSSR.call(this, a, b, c); } catch (_) {}
  };
}

function buildProxy(tagName) {
  const p = document.createElement(tagName);
  p.id = tagName === 'input' ? 'kbProxy' : 'kbProxyTA';
  if (tagName === 'input') p.type = 'text';
  p.tabIndex = -1;
  p.setAttribute('aria-hidden', 'true');
  // font-size 16px: iOS zooms the page for anything smaller. Top of the page: always "visible".
  p.style.cssText = 'position:absolute;top:0;left:0;width:1px;height:1px;padding:0;margin:0;border:0;' +
    'opacity:0;pointer-events:none;font-size:16px;color:transparent;background:transparent;' +
    'caret-color:transparent;resize:none;overflow:hidden;';
  document.body.appendChild(p);

  // proxy → real field
  p.addEventListener('input', (e) => {
    vSel = null; vSelApplied = false; hideCallout();
    copyOwnProp(target, 'value').set.call(target, p.value);
    caretKey = '';
    target.dispatchEvent(new InputEvent('input', {
      bubbles: true, composed: true, inputType: e.inputType || 'insertText', data: e.data
    }));
  });
  ['keydown', 'keypress', 'keyup'].forEach(type => {
    p.addEventListener(type, (e) => {
      // keypress is only forwarded for non-chat fields (login handlers listen on it)
      if (type === 'keypress' && target === messageInput) return;
      // bubbles:false → only listeners on the field see the copy; the original
      // event still bubbles to document listeners by itself (no double delivery).
      const ne = new KeyboardEvent(type, {
        key: e.key, code: e.code, keyCode: e.keyCode, which: e.which, charCode: e.charCode, location: e.location,
        shiftKey: e.shiftKey, ctrlKey: e.ctrlKey, altKey: e.altKey, metaKey: e.metaKey,
        repeat: e.repeat, isComposing: e.isComposing, bubbles: false, cancelable: true
      });
      const ok = target.dispatchEvent(ne);
      if (!ok) { e.preventDefault(); return; }
      // Enter in a single-line non-chat field submits its form, like a real field would.
      if (type === 'keypress' && e.key === 'Enter' && target !== messageInput && target.tagName !== 'TEXTAREA' &&
          target.form && target.form.requestSubmit) {
        try { target.form.requestSubmit(); } catch (_) {}
      }
    });
  });
  // Typing over a virtual selection: right before an editing key lands, hand the range to the
  // proxy for real so the native insert / delete replaces it. It is collapsed again afterwards.
  p.addEventListener('keydown', (e) => {
    if (!vSel || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key.length === 1 || e.key === 'Backspace' || e.key === 'Delete' || e.key === 'Enter') {
      try { p.setSelectionRange(vSel.s, vSel.e); vSelApplied = true; } catch (_) {}
    }
  }, true);
  p.addEventListener('keyup', () => {
    if (!vSelApplied) return;
    vSelApplied = false;
    if (vSel) { try { p.setSelectionRange(vSel.e, vSel.e); } catch (_) {} }   // key did not edit: keep selection
  }, true);
  return p;
}

if (USE_TOP_PROXY) {
  proxyIN = buildProxy('input');
  proxyTA = buildProxy('textarea');
  setTarget(messageInput);
  hookMirror(messageInput);
  document.addEventListener('selectionchange', () => { if (proxyFocused()) caretKey = ''; });
}

// No cached keyboard height anywhere: everything below reads the live visualViewport.
// (Drop the old persisted value so nothing stale lingers in storage.)
try { localStorage.removeItem('kbHeight'); } catch (_) {}

// ── SOFT KEYBOARD BRIDGE ──────────────────────────────────────────────────
// On iPads / tablets / Duo-unfolded, the soft keyboard (top of this file) replaces the native
// keyboard. The page's viewport never shrinks then, so the visualViewport
// measuring below can't be used: the soft keyboard TELLS us its height
// (AsklySoftKB.fullHeight() + the 'askly-softkb' event, see section 10).
const SKB = () => (window.AsklySoftKB && window.AsklySoftKB.active()) ? window.AsklySoftKB : null;
const skbActive = () => !!SKB();
// Height to lift by right now. Soft keyboard: it reports its own height. Native keyboard:
// the live viewport (0 until the keyboard has actually started opening; the live
// resize handler + watcher below take over from there).
function kbForOpen() { const s = SKB(); if (s) return s.fullHeight(); const l = liveKeyboardHeight(); return l > 100 ? l : 0; }
// Baseline = full height WITHOUT keyboard. On iOS window.innerHeight does not
// shrink when the keyboard opens, so take the max of both: if the keyboard is
// already up at load (autofocus), visualViewport.height alone is too small and
// the keyboard height would be measured as 0.
let maxViewportHeight = window.visualViewport
  ? Math.max(window.innerHeight, window.visualViewport.height)
  : window.innerHeight;
let isLifting = false;
let isAtBottom = true;
let currentAnimation = null;

let activeOtherInput = null;
let activeOtherContainer = null;
let activeOtherRect = null;
const otherFocused = () => !!activeOtherInput && (document.activeElement === activeOtherInput || (proxyFocused() && target === activeOtherInput));

// Live-only keyboard height for "other inputs". Never cached.
let otherInputKbHeight = 0;

// Extra bottom padding added while the message input has grown past its
// 1-line height (see autoGrow() in script.js, which calls
// window._setInputGrowExtra on every keystroke). smoothLiftMessages folds
// this into basePadding so keyboard-lift and typing-growth padding add
// together instead of one wiping out the other whenever the lift
// animation recalculates (which happens on every viewport resize while
// the keyboard is open).
let _inputGrowExtra = 0;
// Current bottom room (px) applied to #chatMessages via --kb-pad.
let _curPad = null;
function setChatPad(px) {
  _curPad = px;
  chatMessages.style.setProperty('--kb-pad', px + 'px');
  chatMessages.style.setProperty('padding-bottom', '0px', 'important');
}
// Keyboard height last used by smoothLiftMessages, kept so growth changes
// while the keyboard is open can re-run the SAME lifted target instead of
// collapsing back to the no-keyboard base padding.
let _lastKbHeightForLift = 0;
window._setInputGrowExtra = function(px) {
  _inputGrowExtra = Math.max(0, px || 0);
  // Route through smoothLiftMessages itself (short duration) so this is
  // always an eased transition, never a hard snap, and always lands on
  // the correct target — base padding alone with no keyboard, or
  // base + keyboard-lift when the keyboard is up. adjustScroll: false
  // because growth should only change padding — it must never force
  // scrollTop to an absolute target, or every keystroke (and the very
  // first call on load) yanks the view to whatever scrollHeight/clientHeight
  // computes to at that instant, which is what was scrolling the chat to
  // the top.
  //
  // keepPinned: true is the one exception. If the user is sitting at the
  // bottom (reading the latest message), the padding animation itself
  // keeps them pinned there on EVERY frame while it grows/shrinks.
  // Snapping scrollTop here, before the padding has actually changed, used
  // to leave the view stuck at the OLD bottom — so when a paste (or a
  // restored draft) made the input jump to full height, the last messages
  // ended up behind it until you scrolled or re-focused the input.
  smoothLiftMessages(_lastKbHeightForLift, 120, { adjustScroll: false, keepPinned: true });
};

// ── SPRING LIFT (bar + messages ride ONE spring) ──────────────────────────
// Why it lagged before:
//  * the bar animated `padding-bottom` (layout every frame) and its ResizeObserver
//    in script.js rewrote --btmchat-h on <html> every frame (style recalc of the
//    whole document),
//  * the messages animated --kb-pad every frame (re-layout of the whole message
//    list) and then read/wrote scrollTop (forced sync layout),
//  * the bar and the messages ran as two unrelated animations, started on timers
//    (90ms / 280ms) with guessed heights, so they drifted apart and restarted
//    each other.
// Now: nothing is lifted until a REAL keyboard height exists. Then one critically
// damped spring (the same family iOS uses, no bounce) drives the bar with a
// compositor `transform` and the messages with `scrollTop`. The bottom room is
// set ONCE up front (growing it is invisible: it is empty space under the last
// message), so there is zero layout work per frame.
const LIFT_FREQ = 12;        // rad/s: higher = snappier. 12 ≈ iOS keyboard feel (settles in ~0.45s)
const LIFT_FREQ_SOFT = 20;   // the on-screen soft keyboard has its own quick CSS slide
const LIFT_RAMP = 100;       // px over which the fixed bar/safe-area offsets fade in (no jump at v=0)

const PIN_TOLERANCE = 5;

function distFromBottom() {
  return chatMessages.scrollHeight - chatMessages.scrollTop - chatMessages.clientHeight;
}

let cachedSafeAreaBottom = null;
function getSafeAreaBottom() {
  if (cachedSafeAreaBottom !== null) return cachedSafeAreaBottom;
  const div = document.createElement('div');
  div.style.paddingBottom = 'env(safe-area-inset-bottom)';
  document.body.appendChild(div);
  cachedSafeAreaBottom = parseFloat(getComputedStyle(div).paddingBottom) || 0;
  document.body.removeChild(div);
  return cachedSafeAreaBottom;
}

// calc(50px + env(safe-area-inset-bottom)) + any extra the growing input needs.
// (No DOM probe: the safe-area value is cached.)
function getBasePadding() {
  return 70 + getSafeAreaBottom() + _inputGrowExtra;
}

// Bottom room for a given keyboard height. iOS already covers the safe area once
// the keyboard is up, so it is subtracted from the lift.
function padFor(kb) {
  return getBasePadding() + (kb > 0 ? kb - getSafeAreaBottom() - barExtraDrop() : 0);
}

const lift = { v: 0, vel: 0, target: 0, raf: 0, t: 0, base: 0, mStart: 0, written: null, pin: false };
// The input bar gets its OWN, faster spring so it comes up right away; the messages
// keep the softer one and glide up behind it.
const LIFT_FREQ_BAR = 17;
const bar = { v: 0, vel: 0, target: 0 };
let lastRealKb = 0;   // last real keyboard height seen this session (memory only, never stored)

// While the keyboard is up, the bar's own bottom padding (safe area included) is
// cancelled and replaced by KB_GAP: the extra padding slides behind the keyboard.
// The CSS padding itself is never touched, so it is back as soon as the bar drops.
const KB_GAP = 0;   // px between the bar's content and the keyboard

// How much less than the keyboard height the bar has to travel.
function barTrim() {
  return btmPad - KB_GAP + (skbActive() ? 0 : KB_EXTRA_TRIM);
}
// Difference from the previous trim, so the messages drop by the same amount as
// the bar and the space between the last message and the bar stays as it was.
function barExtraDrop() {
  const old = btmchat.classList.contains('oldkl');
  const prev = skbActive() ? (old ? 0 : btmPad - 8) : (old ? KB_EXTRA_TRIM : 15 + KB_EXTRA_TRIM);
  return barTrim() - prev;
}
// How far the bottom bar rides up for lift value v (trim faded in over LIFT_RAMP).
function liftBarOffset(v) {
  if (v <= 0) return 0;
  return v - barTrim() * Math.min(1, v / LIFT_RAMP);
}
// How far the messages ride up.
function liftMsgShift(v) {
  if (v <= 0) return 0;
  return v - (getSafeAreaBottom() + barExtraDrop()) * Math.min(1, v / LIFT_RAMP);
}

// The bar rises on a transform, so while it is ahead of the keyboard the strip under it
// would show the chat. A filler with the SAME bar background rides under it and
// hides that gap. Its height is set once per target (never per frame).
function setBarFill(px) { btmchat.style.setProperty('--bar-fill', Math.max(0, Math.round(px)) + 'px'); }

function applyBar(v) {
  const off = liftBarOffset(v);
  btmchat.style.transform = off > 0.01 ? 'translate3d(0,' + (-off) + 'px,0)' : '';
}
function applyMsgs(v) {
  const el = chatMessages;
  if (lift.written !== null) {
    const d = el.scrollTop - lift.written;
    if (Math.abs(d) > 1.5) lift.base += d;           // someone else scrolled: keep following 1:1
  }
  const max = el.scrollHeight - el.clientHeight;
  const s = Math.max(0, Math.min(max, lift.base + liftMsgShift(v) - lift.mStart));
  el.scrollTop = s;
  lift.written = el.scrollTop;
}

function stepSpring(o, target, w, dt) {
  const n = Math.max(1, Math.ceil(dt / 0.004)), h = dt / n;
  for (let i = 0; i < n; i++) {                      // critically damped spring, sub-stepped
    const a = -w * w * (o.v - target) - 2 * w * o.vel;
    o.vel += a * h;
    o.v += o.vel * h;
  }
  if (Math.abs(o.v - target) < 0.25 && Math.abs(o.vel) < 3) { o.v = target; o.vel = 0; return true; }
  return false;
}

function liftFrame(now) {
  lift.raf = 0;
  const dt = Math.min(Math.max((now - lift.t) / 1000, 0), 0.05);
  lift.t = now;
  const soft = skbActive();
  const barDone = stepSpring(bar, lift.target || bar.target, soft ? LIFT_FREQ_SOFT : LIFT_FREQ_BAR, dt);
  const msgDone = stepSpring(lift, lift.target, soft ? LIFT_FREQ_SOFT : LIFT_FREQ, dt);
  applyBar(bar.v);
  applyMsgs(lift.v);
  // The drawn caret / selection overlay must move in the same frame as the field.
  if (proxyEl && proxyFocused()) updateCaret();
  if (!barDone || !msgDone) { lift.raf = requestAnimationFrame(liftFrame); return; }
  onLiftSettled();
}

function onLiftSettled() {
  // Nothing moves any more: trim the bottom room to its final size (ONE layout).
  const fin = padFor(lift.target);
  if (_curPad !== fin) setChatPad(fin);
  if (lift.pin && lift.target > 0) chatMessages.scrollTop = chatMessages.scrollHeight;
  lift.written = null;
  setBarFill(lift.target > 0 ? liftBarOffset(lift.target) + 6 : 0);
}

function startLift() {
  if (lift.raf) return;
  lift.base = chatMessages.scrollTop;
  lift.mStart = liftMsgShift(lift.v);
  lift.written = lift.base;
  lift.pin = isAtBottom || distFromBottom() < PIN_TOLERANCE;
  lift.vel = 0;
  lift.t = performance.now();
  lift.raf = requestAnimationFrame(liftFrame);
}

// Bar only, at the moment of the tap: use the height we saw last time so the input
// starts rising immediately. The real height re-aims the spring a moment later.
function barHeadStart() {
  if (lastRealKb > 100 && lift.target === 0 && bar.target === 0) { bar.target = lastRealKb; startLift(); }
}

// Lift bar + messages to kb px. Safe to call as often as you like: same target = no-op,
// a new target while moving just re-aims the running springs (velocity is kept).
function liftTo(kb, opts) {
  kb = Math.max(0, kb || 0);
  _lastKbHeightForLift = kb;
  if (kb > 100) lastRealKb = kb;
  if (kb > 0) btmPad = parseFloat(getComputedStyle(btmchat).paddingBottom) || 0;
  const snap = !!(opts && opts.snap);

  if (!snap && Math.abs(kb - lift.target) < 0.5 && Math.abs(kb - bar.target) < 0.5 && (lift.raf || lift.v === kb)) return;
  lift.target = kb; bar.target = kb;
  { const cur = parseFloat(btmchat.style.getPropertyValue('--bar-fill')) || 0;
    setBarFill(Math.max(cur, liftBarOffset(kb) + 6)); }

  // Growing the bottom room is invisible (empty space below the last message), so do it
  // up front. Shrinking waits for the spring to settle so nothing clamps mid-flight.
  const need = padFor(kb);
  if (_curPad === null || need > _curPad || snap) setChatPad(need);

  if (snap) {
    if (lift.raf) { cancelAnimationFrame(lift.raf); lift.raf = 0; }
    const pinned = isAtBottom || distFromBottom() < PIN_TOLERANCE;
    const delta = liftMsgShift(kb) - liftMsgShift(lift.v);
    lift.v = kb; lift.vel = 0; lift.written = null;
    bar.v = kb; bar.vel = 0;
    applyBar(kb);
    chatMessages.scrollTop = pinned ? chatMessages.scrollHeight : chatMessages.scrollTop + delta;
    return;
  }
  startLift();
}

// The input grew / shrank (typing, paste, send): only the room under the last
// message changes. If the user is at the bottom, glide them along (short, no spring).
let growRaf = 0;
function growPad() {
  const pinned = isAtBottom || distFromBottom() < PIN_TOLERANCE;
  const prev = _curPad === null ? 0 : _curPad;
  const want = padFor(lift.target);
  setChatPad(lift.raf ? Math.max(want, prev) : want);
  if (lift.raf) { if (pinned) lift.base += (_curPad - prev); return; }   // spring running: shift its reference
  if (!pinned) return;
  cancelAnimationFrame(growRaf);
  const s0 = chatMessages.scrollTop, t0 = performance.now();
  const tick = (now) => {
    const p = Math.min(1, (now - t0) / 120), e = 1 - Math.pow(1 - p, 3);
    const max = chatMessages.scrollHeight - chatMessages.clientHeight;
    chatMessages.scrollTop = s0 + (max - s0) * e;
    growRaf = p < 1 ? requestAnimationFrame(tick) : 0;
  };
  growRaf = requestAnimationFrame(tick);
}

// Kept for the existing callers (script.js -> _setInputGrowExtra, resize handlers...).
function smoothLiftMessages(kbHeight, duration, opts = {}) {
  if (opts.adjustScroll === false) { growPad(); return; }
  liftTo(kbHeight);
}


// ── BOTTOM CHAT BAR ────────────────────────────────────────────────────────
// Default: padding method. If btmchat has class "oldkl": translateY method.

let btmPad = parseFloat(getComputedStyle(btmchat).paddingBottom) || 0;   // re-read on each lift (rotation)

// iOS 26+ adds a few extra px above the keyboard. Trim them so the bar sits as
// close to the input as it did on iOS 18. iOS 26 freezes the "OS x_y" token in the
// user agent at 18_x, so the real version comes from "Version/26" when Safari
// sends it. Home-screen apps often omit that token, so a manual override exists:
// localStorage.askly_ios26 = '1' (force on) or '0' (force off).
const IOS_TRIM_PX = 10;
const IS_IOS26_PLUS = (() => {
  try {
    const o = localStorage.getItem('askly_ios26');
    if (o === '1') return true;
    if (o === '0') return false;
  } catch (_) {}
  const ua = navigator.userAgent;
  const isIOS = /iPhone|iPad|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  if (!isIOS) return false;
  const v = ua.match(/Version\/(\d+)/), os = ua.match(/OS (\d+)_/);
  return Math.max(v ? +v[1] : 0, os ? +os[1] : 0) >= 26;
})();
const KB_EXTRA_TRIM = IS_IOS26_PLUS ? IOS_TRIM_PX : 0;

// Real keyboard height: how far the visible viewport's bottom is above the
// bottom edge of the app, measured live. (The old "remembered full height minus
// viewport height" over-reports on iOS 26/27, which is the extra space.)
function liveKeyboardHeight() {
  if (NATIVE_KB) return nativeKbPx;   // the app measures it; the web view never resizes
  const vv = window.visualViewport;
  if (!vv) return 0;
  const host = btmchat.offsetParent || document.body;
  // iOS reports the SAME page shift twice when it scrolls the page to reveal the
  // input (emoji toggle): the host rect moves up by scrollY AND vv.offsetTop
  // goes up by the same amount. Subtracting both made the lift too small by 2x
  // the shift, so each emoji cycle dropped the bar lower. Count the shift ONCE:
  // take the host's un-scrolled bottom and remove the larger of the two.
  const scrolled = window.scrollY || 0;
  const shift = Math.max(scrolled, vv.offsetTop);
  return Math.max(0, host.getBoundingClientRect().bottom + scrolled - vv.height - shift);
}

// ── LIFT ENTRY POINTS ─────────────────────────────────────────────────────
// No timers, no guessing: nothing lifts until a REAL keyboard height exists.
// Native keyboard: the first visualViewport resize reports it (onKbViewportChange /
// the watcher below call liftTo). Soft keyboard: it knows its own height up front.
let liftTimer = null;
function scheduleMessageLift() {
  const s = SKB();
  if (s) { liftTo(s.fullHeight()); return; }
  const live = liveKeyboardHeight();
  if (live > 100) liftTo(live); else barHeadStart();
}
// Old name, kept so every existing call site still works: bar and messages are one lift now.
function setBtmChatPadding(kbHeight) { liftTo(kbHeight); }

// ── OTHER INPUT LIFT HELPERS ───────────────────────────────────────────────
// Default: padding method. If the container has class "oldkl" (or the input
// is inside an ".oldkl" ancestor): original translateY method.

function getLiftTarget(input) {
  return input.closest('[data-lift-container]') || input.parentElement;
}

// Finds the element that should be lifted. If an .oldkl element wraps the
// input (or is the input's lift container), that wins and uses translate.
function resolveLiftContainer(input) {
  // Login / sign up / forgot password pages: only the Continue / Sign In button rides up (see liftAuthButton).
  const authBtn = authLiftEl(input);
  if (authBtn) return { container: authBtn, useTranslate: false };

  const oldAncestor = input.closest('.oldkl');
  if (oldAncestor) return { container: oldAncestor, useTranslate: true };

  const container = input.closest('.lift-parent') || getLiftTarget(input);
  if (!container) return { container: null, useTranslate: false };

  return { container, useTranslate: container.classList.contains('oldkl') };
}

// ── ANDROID APP: MEASURED LIFT ─────────────────────────────────────────────
// In the Android app the web view is NOT resized: the keyboard just covers the bottom
// `kbHeight` px of it, and the app tells us that height. The old formula worked it out
// from the input's position at FOCUS time, but the page moves after that (the app sets
// --native-nav-bottom to 0 when the keyboard opens, so <body> grows down by the nav bar
// height; centred / bottom-docked panels move too), so the lift came out too small.
// Instead we MEASURE: try the padding, read where the field really ends up, and correct
// until it sits just above the keyboard. Works for any layout (docked, centred, scrolling).
const NATIVE_LIFT_GAP = 12;   // px of space kept between the field (or its button) and the keyboard

// The primary button right under the field (Continue / Sign In) should stay visible too.
function nativeKeepVisibleEl(input, container) {
  try {
    const ir = input.getBoundingClientRect();
    for (const b of container.querySelectorAll('button')) {
      if (!(input.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING)) continue;
      if (!b.getClientRects().length) continue;
      const br = b.getBoundingClientRect();
      if (br.top >= ir.bottom - 1 && br.top - ir.bottom < 220) return b;
    }
  } catch (_) {}
  return input;
}

function nativeLiftExtra(input, container, basePad, kbHeight) {
  const keep = nativeKeepVisibleEl(input, container);
  const target = window.innerHeight - kbHeight - NATIVE_LIFT_GAP;   // lowest allowed bottom edge
  const prevT = container.style.transition;
  const prevP = container.style.paddingBottom;
  const bottomAt = (extra) => {
    container.style.paddingBottom = (basePad + extra) + 'px';
    void container.offsetHeight;                                    // force layout
    return keep.getBoundingClientRect().bottom;
  };
  let extra = 0;
  try {
    container.style.transition = 'none';
    const b0 = bottomAt(0);
    const need = b0 - target;
    if (need > 0) {
      const b1 = bottomAt(need);
      const moved = b0 - b1;                                        // how far `need` px of padding really lifted it
      extra = moved > 0.5 ? Math.min(need * need / moved, need * 4) : need;
      if (extra !== need) {
        const resid = bottomAt(extra) - target;                     // one verify pass
        if (resid > 1 && moved > 0.5) extra += resid * need / moved;
      }
      extra = Math.max(0, Math.min(extra, window.innerHeight));
    }
  } catch (_) {
    extra = 0;
  } finally {
    container.style.paddingBottom = prevP;                          // go back, so the CSS transition animates the real change
    void container.offsetHeight;
    container.style.transition = prevT;
  }
  return extra;
}

// The Continue / Sign In button of the login, sign up or forgot password page this field is on.
function authLiftEl(input) {
  const scope = input.closest('#loginFlow .login-step, .signup-content');
  if (!scope) return null;
  const cands = scope.querySelectorAll('.auth-flow-footer, .signup-step > .auth-btn-row, .signup-step > .btn-auth-primary, #forgotNextBtn');
  for (const el of cands) if (el.getClientRects().length) return el;
  return null;
}

// Only the button moves (translateY). The title, image, field and hint stay exactly where they are.
function liftAuthButton(btn, input, kbHeight, rect) {
  const up = Math.max(0, kbHeight - (getSafeAreaBottom() || 0));
  btn.dataset.authLift = '1';
  btn.style.transition = 'transform 0.25s ease-out';
  btn.style.transform = up > 0 ? `translateY(-${up}px)` : '';
  activeOtherInput = input;
  activeOtherContainer = btn;
  activeOtherRect = rect || input.getBoundingClientRect();
}

function liftOtherInput(input, kbHeight, rect) {
  const { container, useTranslate } = resolveLiftContainer(input);
  if (!container) return;
  if (container.classList.contains('auth-flow-footer') || container.id === 'forgotNextBtn' || container.parentElement && container.parentElement.classList.contains('signup-step')) {
    liftAuthButton(container, input, kbHeight, rect);
    return;
  }

  const liftParentAncestor = input.closest('.lift-parent');
  const r = rect || input.getBoundingClientRect();

  if (useTranslate) {
    // ── OLD METHOD (translateY) ──
    if (liftParentAncestor) {
      container.style.transition = 'transform 0.25s ease-out';
      container.style.transform = `translateY(-${kbHeight}px)`;
    } else {
      const spaceBelow = window.innerHeight - r.bottom;

      if (spaceBelow < kbHeight) {
        const moveAmount = kbHeight - spaceBelow + 5;
        container.style.transition = 'transform 0.25s ease-out';
        container.style.transform = `translateY(-${moveAmount}px)`;
      } else {
        container.style.transform = '';
      }
    }
  } else {
    // ── NEW METHOD (padding) ──
    if (container.dataset.origPadBottom === undefined) {
      container.dataset.origPadBottom = getComputedStyle(container).paddingBottom;
    }
    const basePad = parseFloat(container.dataset.origPadBottom) || 0;

    let extra = 0;
    if (liftParentAncestor) {
      extra = kbHeight;
    } else if (NATIVE_KB) {
      extra = nativeLiftExtra(input, container, basePad, kbHeight);   // Android app: measured, see above
    } else {
      const spaceBelow = window.innerHeight - r.bottom;
      if (spaceBelow < kbHeight) {
        extra = kbHeight - spaceBelow + 5;
      }
    }

    container.style.transition = 'padding-bottom 0.25s ease-out';
    container.style.paddingBottom = extra > 0 ? `${basePad + extra}px` : '';

    if (extra > 0 && !NATIVE_KB) {
      requestAnimationFrame(() => {
        input.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      });
    }
  }

  activeOtherInput = input;
  activeOtherContainer = container;
  activeOtherRect = r;
}

function dropOtherInput() {
  if (!activeOtherContainer) return;
  const container = activeOtherContainer;

  if (container.dataset.authLift) {
    // login / sign up / forgot button: slide back down
    container.style.transition = 'transform 0.3s ease';
    container.style.transform = '';
    delete container.dataset.authLift;
    setTimeout(() => { container.style.transition = ''; }, 300);
    activeOtherInput = null;
    activeOtherContainer = null;
    activeOtherRect = null;
    return;
  }

  if (container.classList.contains('oldkl')) {
    // ── OLD METHOD (translateY) ──
    container.style.transition = 'transform 0.3s ease';
    container.style.transform = '';
  } else {
    // ── NEW METHOD (padding) ──
    container.style.transition = 'padding-bottom 0.3s ease';
    container.style.paddingBottom = '';
    delete container.dataset.origPadBottom;
  }

  setTimeout(() => {
    container.style.transition = '';
  }, 300);

  activeOtherInput = null;
  activeOtherContainer = null;
  activeOtherRect = null;
}

// ── 1. Measure & cache keyboard height (REALTIME UPDATES) ─────────────────

function onKbViewportChange() {
    if (skbActive()) return;   // soft keyboard drives the lifts via 'askly-softkb'
    const kbHeight = liveKeyboardHeight();
    if (kbHeight > 100) {
      // First real height (or any later change: emoji, QuickType bar...): aim the spring at it.
      if (chatFocused() && Math.abs(kbHeight - lift.target) >= 1) liftTo(kbHeight);

      otherInputKbHeight = kbHeight;
      if (otherFocused()) {
        liftOtherInput(activeOtherInput, otherInputKbHeight, activeOtherRect);
      }
    }
}
if (window.visualViewport) window.visualViewport.addEventListener('resize', onKbViewportChange);
if (NATIVE_KB) {
  let zeroT = null;
  window.addEventListener('askly-native-kb', (e) => {
    nativeKbPx = Math.max(0, (e.detail && +e.detail.height) || 0);
    clearTimeout(zeroT);
    if (nativeKbPx > 100) { onKbViewportChange(); return; }
    // Keyboard hidden by the system (back gesture / hide button) while a field still has focus:
    // blur it so the normal close path resets the lift. Debounced so a keyboard switch can't trigger it.
    zeroT = setTimeout(() => {
      if (nativeKbPx > 0) return;
      if (chatFocused() || otherFocused()) { try { document.activeElement.blur(); } catch (_) {} }
    }, 200);
  });
}

// Initial bottom room so the very first lift starts from the right value.
setChatPad(getBasePadding());

// ── LIVE KEYBOARD WATCH ───────────────────────────────────────────────────
// The bar/messages used to be re-positioned ONLY from visualViewport 'resize'
// events (plus a cached height on focus). Switching to the emoji keyboard and
// back changes the keyboard height (the QuickType/accessory bar disappears and
// returns) and iOS does not reliably fire a resize for the way back, so the
// bar stayed at the emoji-keyboard height = underneath the accessory bar.
// While the message input is focused we now READ the live viewport every
// 100ms and re-apply whenever it has settled on a different height than the
// one currently applied. The cached value is only the first guess on open.
let kbWatchTimer = null;
let kbWatchLast = -1;
function startKbWatch() {
  if (NATIVE_KB || kbWatchTimer) return;
  kbWatchTimer = setInterval(() => {
    if (!chatFocused()) { stopKbWatch(); return; }
    if (skbActive() || !window.visualViewport) return;
    // The page must never stay scrolled while the chat input is focused (that is
    // the header sliding up into the status bar after an emoji toggle).
    if (window.scrollY !== 0 || window.visualViewport.offsetTop > 0.5) window.scrollTo(0, 0);
    const live = liveKeyboardHeight();
    const settled = Math.abs(live - kbWatchLast) < 1;   // same on two reads in a row
    kbWatchLast = live;
    // iOS does not reliably fire 'resize' (e.g. coming back from emoji): once the height
    // has settled on a new value, re-aim the spring. Bar and messages move together.
    if (settled && live > 100 && Math.abs(live - lift.target) >= 1) liftTo(live);
  }, 50);
}
function stopKbWatch() {
  clearInterval(kbWatchTimer);
  kbWatchTimer = null;
  kbWatchLast = -1;
}

// ── 2. MAIN CHAT INPUT — Invisible Focus Hack ─────────────────────────────

messageInput.addEventListener('touchstart', handleChatInputPointer, { passive: false });
messageInput.addEventListener('mousedown', handleChatInputPointer, { passive: false });

// iOS proxy mode: taps on a field never focus it. They focus the proxy at the top and put
// the caret where the finger landed. Works for the chat input AND every other input.
let tapStart = null;
let pendingOpen = null;   // Android: tap waiting for touchend to open the field
function openField(f, x, y) {
  const idx = indexFromPoint(x, y, f);
  if (f === messageInput) {
    isLifting = true;
    focusProxy(idx, f);
    const kb = kbForOpen();
    if (kb > 0) setBtmChatPadding(kb, 0.25);
    scheduleMessageLift(280);
  } else {
    focusProxy(idx, f);   // registers its own lift
  }
}
function proxyPointer(e, f) {
  f = f || messageInput;
  const pt = e.touches ? e.touches[0] : e;
  const on = proxyFocused() && target === f;
  if (e.type === 'touchstart') {
    tapStart = { x: pt.clientX, y: pt.clientY, t: performance.now(), f: f };
    if (!on) {
      e.preventDefault();
      if (IS_ANDROID) {
        // Android only raises the keyboard for focus() inside a real tap (touchend), not touchstart.
        pendingOpen = { f: f, x: pt.clientX, y: pt.clientY, t: performance.now() };
        return;
      }
      openField(f, pt.clientX, pt.clientY);
      tapStart = null;
    }
    return;
  }
  // mousedown (trackpad / mouse on iPadOS)
  e.preventDefault();
  if (!on) openField(f, pt.clientX, pt.clientY);
  else tapAt(pt.clientX, pt.clientY);
}
// On iOS the visible chat input has pointer-events:none, so taps land on whatever is underneath;
// we test whether the point is inside its rect. Other inputs receive their taps normally.
function rectHit(el, pt) {
  const r = el.getBoundingClientRect();
  return r.width > 0 && pt.clientX >= r.left && pt.clientX <= r.right && pt.clientY >= r.top && pt.clientY <= r.bottom;
}
// Buttons that sit ON TOP of the chat input (the sticker icon lives inside the field, over its left
// padding). The input has pointer-events:none, so the rect test below would count a tap on such a
// button as a tap on the field: it would open the keyboard AND preventDefault the touch, which also
// kills the button's click. A tap whose real target is one of these buttons belongs to the button.
const INPUT_OVERLAY_BTN = '#stickerBtn, .msg-sticker-btn, #msgField button';
function fieldFromEvent(e, pt) {
  if (proxyFocused() && target !== messageInput && e.target === target) return target;
  if (e.target && e.target.closest && e.target.closest(INPUT_OVERLAY_BTN)) return null;
  return rectHit(messageInput, pt) ? messageInput : null;
}
function syncPointerMode() {
  if (!proxyEl) return;
  if (useProxy()) messageInput.style.setProperty('pointer-events', 'none', 'important');
  else messageInput.style.removeProperty('pointer-events');
}
if (proxyEl) {
  messageInput.removeAttribute('autofocus');
  syncPointerMode();
  window.addEventListener('askly-softkb', syncPointerMode);
  let dragLast = null, pressT = null;
  const cancelPress = () => { clearTimeout(pressT); pressT = null; };
  const inCallout = (e) => !!(e.target && e.target.closest && e.target.closest('#kbCallout, .kbh'));
  document.addEventListener('touchstart', (e) => {
    syncPointerMode();
    cancelPress();
    if (inCallout(e)) { tapStart = null; dragLast = null; return; }
    if (!useProxy() || e.touches.length !== 1) { tapStart = null; dragLast = null; return; }
    const pt0 = e.touches[0];
    const f = fieldFromEvent(e, pt0);
    if (!f) { tapStart = null; dragLast = null; return; }
    dragLast = { x: pt0.clientX, y: pt0.clientY, sx: pt0.clientX, sy: pt0.clientY, f: f, moving: false, idx: null };
    if (e.cancelable) e.preventDefault();   // iOS must not start its own scroll / selection slider on this touch
    proxyPointer(e, f);
    // Long press (keyboard already up): put the caret there and show the menu.
    if (proxyFocused() && tapStart) {
      const px = pt0.clientX, py = pt0.clientY;
      pressT = setTimeout(() => {
        pressT = null; tapStart = null;
        if (!proxyFocused() || target !== f) return;
        const idx = indexFromPoint(px, py);
        if (!(vSel && idx >= vSel.s && idx <= vSel.e)) { vSel = null; vSelApplied = false; setProxyCaret(idx); }
        showCallout();
      }, 450);
    }
  }, { capture: true, passive: false });
  // Drag inside a field moves the caret live under the finger (optimistic): wherever the finger
  // is lifted is where the caret stays. Near the edges the field auto-scrolls so you can reach text
  // that is out of view. (Native scrolling/selection gestures are cancelled: they can't work here.)
  // The finger's latest position is stored on every touchmove; a per-frame loop does the work, so
  // the caret keeps following the finger (and is re-asserted every frame) for as long as the touch
  // lasts, wherever on the screen it goes. Nothing can pull it back until the finger is lifted.
  let dragRaf = null;
  const clampTo = (f, x, y) => {
    const r = f.getBoundingClientRect();
    return [Math.max(r.left + 1, Math.min(r.right - 1, x)), Math.max(r.top + 1, Math.min(r.bottom - 1, y)), r];
  };
  const dragFrame = () => {
    dragRaf = null;
    const d = dragLast;
    if (!d || !d.moving || !useProxy()) return;
    const f = d.f;
    if (proxyFocused() && target === f) {
      const [cx, cy, r] = clampTo(f, d.x, d.y);
      const scrolled = autoScrollField(f, d.x, d.y, r);
      if (vSel) { vSel = null; vSelApplied = false; }
      if (scrolled || d.dirty || d.idx == null) {
        d.dirty = false;
        const ni = indexFromPoint(cx, cy, f, d.idx);
        if (indexFromPoint.hit || d.idx == null) d.idx = ni;
      }
      if (d.idx != null && (proxyEl.selectionStart !== d.idx || proxyEl.selectionEnd !== d.idx)) setProxyCaret(d.idx);
    }
    dragRaf = requestAnimationFrame(dragFrame);
  };
  const onDragMove = (e) => {
    if (!dragLast || !useProxy()) return;
    let t0 = null;
    for (let i = 0; i < e.touches.length; i++) { t0 = e.touches[i]; break; }
    if (!t0) return;
    if (!dragLast.moving) {
      if (Math.hypot(t0.clientX - dragLast.sx, t0.clientY - dragLast.sy) <= 8) return;
      dragLast.moving = true;
      cancelPress();
      hideCallout();
    }
    if (e.cancelable) e.preventDefault();
    if (dragLast.x !== t0.clientX || dragLast.y !== t0.clientY) dragLast.dirty = true;
    dragLast.x = t0.clientX; dragLast.y = t0.clientY;
    if (!dragRaf) dragRaf = requestAnimationFrame(dragFrame);
  };
  document.addEventListener('touchmove', onDragMove, { capture: true, passive: false });
  window.addEventListener('touchmove', onDragMove, { capture: true, passive: false });
  // Wherever the finger is lifted after a drag is where the caret goes, exactly like a tap there.
  // Applied again a few times so nothing that runs late can pull it back.
  const dropCaret = (dl, x, y) => {
    const f = dl.f;
    if (!proxyFocused() || target !== f) return;
    const r = f.getBoundingClientRect();
    const cx = Math.max(r.left + 1, Math.min(r.right - 1, x));
    const cy = Math.max(r.top + 1, Math.min(r.bottom - 1, y));
    let idx = indexFromPoint(cx, cy, f, dl.idx);
    if (!indexFromPoint.hit && dl.idx != null) idx = dl.idx;
    hideCallout(); vSel = null; vSelApplied = false;
    const apply = () => {
      if (!proxyFocused() || target !== f) return;
      if (proxyEl.selectionStart !== idx || proxyEl.selectionEnd !== idx) setProxyCaret(idx);
    };
    setProxyCaret(idx);
    requestAnimationFrame(apply);
    [60, 150, 300].forEach(ms => setTimeout(apply, ms));
  };
  document.addEventListener('touchend', (e) => {
    const po = pendingOpen; pendingOpen = null;
    if (po && useProxy() && e.changedTouches[0]) {
      const t0 = e.changedTouches[0];
      if (Math.hypot(t0.clientX - po.x, t0.clientY - po.y) < 10 && performance.now() - po.t < 600) {
        dragLast = null; tapStart = null; cancelPress();
        openField(po.f, po.x, po.y);
        return;
      }
    }
    const ts = tapStart;
    const dl = dragLast;
    dragLast = null; tapStart = null;
    cancelPress();
    if (dl && dl.moving && useProxy() && e.changedTouches[0]) {
      dropCaret(dl, e.changedTouches[0].clientX, e.changedTouches[0].clientY);
      return;
    }
    if (!useProxy() || !ts || !proxyFocused() || target !== ts.f) return;
    const t = e.changedTouches[0];
    const moved = Math.hypot(t.clientX - ts.x, t.clientY - ts.y);
    const quick = performance.now() - ts.t < 500;
    if (moved < 8 && quick) tapAt(t.clientX, t.clientY);
  }, { capture: true, passive: true });
  document.addEventListener('touchcancel', () => {
    pendingOpen = null;
    const dl = dragLast;
    dragLast = null; tapStart = null; cancelPress();
    if (dl && dl.moving && useProxy()) dropCaret(dl, dl.x, dl.y);
  }, { capture: true, passive: true });
  // Mouse / trackpad: same live drag
  let mDrag = null;
  document.addEventListener('mousemove', (e) => {
    if (!mDrag || !(e.buttons & 1) || !useProxy() || !proxyFocused() || target !== mDrag.f) { mDrag = null; return; }
    if (!mDrag.moving && Math.hypot(e.clientX - mDrag.x, e.clientY - mDrag.y) <= 4) return;
    mDrag.moving = true; hideCallout(); vSel = null; vSelApplied = false;
    const r = mDrag.f.getBoundingClientRect();
    const cx = Math.max(r.left + 1, Math.min(r.right - 1, e.clientX));
    const cy = Math.max(r.top + 1, Math.min(r.bottom - 1, e.clientY));
    const ni = indexFromPoint(cx, cy, mDrag.f, mDrag.idx);
    if (indexFromPoint.hit || mDrag.idx == null) mDrag.idx = ni;
    setProxyCaret(mDrag.idx == null ? ni : mDrag.idx);
  }, { capture: true });
  document.addEventListener('mouseup', () => { mDrag = null; }, { capture: true });
  document.addEventListener('mousedown', (e) => {
    if (inCallout(e)) return;
    if (!useProxy()) return;
    { const f0 = fieldFromEvent(e, e); mDrag = f0 ? { f: f0, x: e.clientX, y: e.clientY, moving: false, idx: null } : null; }
    const f = fieldFromEvent(e, e);
    if (!f) return;
    proxyPointer(e, f);
  }, { capture: true, passive: false });
}

// ── 2b. DRAG TO PLACE THE CARET — native-field mode (iPad soft keyboard, tablets) ─────
// With the soft keyboard the proxy is off and the real field is focused, so iOS handles touches
// itself (its own slider / scroll) and the caret only moved on a tap. Here a drag inside the
// focused field is taken over: the caret follows the finger live, for as long as the touch lasts
// and wherever it goes on screen (clamped to the field, which scrolls at its edges), and it
// stays where the finger is lifted.
(function nativeFieldDrag() {
  if (window.AsklyNativeKB) return;   // iOS-only
  const st = document.createElement('style');
  st.textContent = 'input[data-skb]:focus,textarea[data-skb]:focus,#messageInput:focus{touch-action:none}';
  document.head.appendChild(st);

  const okField = (el) => !!el && el.nodeType === 1 && !el.disabled && !el.readOnly && !isProxy(el) &&
    (el.tagName === 'TEXTAREA' || (el.tagName === 'INPUT' && OK_FIELD.test(el.type || 'text')));
  let d = null, raf = null;

  const place = (el, idx) => {
    try { if (el.selectionStart !== idx || el.selectionEnd !== idx) el.setSelectionRange(idx, idx); } catch (_) {}
  };
  const frame = () => {
    raf = null;
    if (!d || !d.moving) return;
    const el = d.el;
    if (!el.isConnected || document.activeElement !== el) { d = null; return; }
    const r = el.getBoundingClientRect();
    const cx = Math.max(r.left + 1, Math.min(r.right - 1, d.x));
    const cy = Math.max(r.top + 1, Math.min(r.bottom - 1, d.y));
    const EDGE = 18, STEP = 8;
    let scrolled = false;
    if (el.tagName === 'TEXTAREA') {
      if (d.y < r.top + EDGE) { el.scrollTop -= STEP; scrolled = true; }
      else if (d.y > r.bottom - EDGE) { el.scrollTop += STEP; scrolled = true; }
    } else {
      if (d.x < r.left + EDGE) { el.scrollLeft -= STEP; scrolled = true; }
      else if (d.x > r.right - EDGE) { el.scrollLeft += STEP; scrolled = true; }
    }
    if (scrolled || d.dirty || d.idx == null) {
      d.dirty = false;
      const ni = indexFromPoint(cx, cy, el, d.idx);
      if (indexFromPoint.hit || d.idx == null) d.idx = ni;
    }
    if (d.idx != null) place(el, d.idx);     // re-asserted every frame: nothing can pull it back
    raf = requestAnimationFrame(frame);
  };
  const finish = (e) => {
    const cur = d; d = null;
    if (!cur || !cur.moving) return;
    const el = cur.el;
    if (document.activeElement !== el) return;
    const t = e && e.changedTouches && e.changedTouches[0];
    const r = el.getBoundingClientRect();
    const x = t ? t.clientX : cur.x, y = t ? t.clientY : cur.y;
    let idx = indexFromPoint(Math.max(r.left + 1, Math.min(r.right - 1, x)), Math.max(r.top + 1, Math.min(r.bottom - 1, y)), el, cur.idx);
    if (!indexFromPoint.hit && cur.idx != null) idx = cur.idx;
    const apply = () => { if (document.activeElement === el) place(el, idx); };
    apply();
    requestAnimationFrame(apply);
    [60, 150, 300].forEach(ms => setTimeout(apply, ms));
  };

  document.addEventListener('touchstart', (e) => {
    d = null;
    if (useProxy() || e.touches.length !== 1) return;
    const el = e.target;
    if (!okField(el) || el !== document.activeElement) return;   // first tap just focuses, natively
    const t = e.touches[0];
    d = { el, sx: t.clientX, sy: t.clientY, x: t.clientX, y: t.clientY, moving: false, idx: null, dirty: false };
  }, { capture: true, passive: true });

  const onMove = (e) => {
    if (!d || useProxy()) return;
    const t = e.touches[0];
    if (!t) return;
    if (!d.moving) {
      if (Math.hypot(t.clientX - d.sx, t.clientY - d.sy) <= 8) return;
      d.moving = true;
    }
    if (e.cancelable) e.preventDefault();      // iOS must not scroll / run its own slider
    if (d.x !== t.clientX || d.y !== t.clientY) d.dirty = true;
    d.x = t.clientX; d.y = t.clientY;
    if (!raf) raf = requestAnimationFrame(frame);
  };
  document.addEventListener('touchmove', onMove, { capture: true, passive: false });
  window.addEventListener('touchmove', onMove, { capture: true, passive: false });
  document.addEventListener('touchend', finish, { capture: true, passive: true });
  document.addEventListener('touchcancel', finish, { capture: true, passive: true });
})();

function handleChatInputPointer(e) {
  if (useProxy()) { proxyPointer(e); return; }
  if (NATIVE_KB && IS_ANDROID) return;   // normal tap focus: Android opens the keyboard for a real tap only
  if (document.activeElement === messageInput) return;

  e.preventDefault();
  isLifting = true;

  // Same sequence programmatic focus now uses: hide → focus → fade in.
  invisibleFocus(messageInput, undefined, '0.50s');

  const kb = kbForOpen();

  // 1. Lift the bar immediately. 2. Messages follow once the real keyboard
  // height is known (resize events re-arm this; 280ms is the fallback when
  // the keyboard is already open / height unchanged and no resize fires).
  if (kb > 0) setBtmChatPadding(kb, 0.25);
  scheduleMessageLift(280);
}

// Programmatic focus (autofocus handled in code, .focus() from anywhere).
// The invisible-focus sequence itself lives in the HTMLElement.prototype.focus
// wrapper at the top of this file; this only does the sequenced lift: bar
// first, then messages once the keyboard height has settled.
function liftForMessageInput() {
  const kb = kbForOpen();
  if (kb > 0) setBtmChatPadding(kb, 0.25);
  scheduleMessageLift(280);
}

function onChatFocus() {
  startKbWatch();
  if (isLifting) {
    isLifting = false;   // tap path already handled its own lift
    return;
  }
  // Not a tap (programmatic focus): the wrapper already hid the field and
  // will fade it in next frame, exactly like a tap. Just run the lift.
  liftForMessageInput();
}
messageInput.addEventListener('focus', () => {
  // iOS: something focused the visible input anyway (autofocus attr, label...). Redirect.
  if (useProxy()) { focusProxy(); return; }
  onChatFocus();
});
[proxyIN, proxyTA].forEach(p => p && p.addEventListener('focus', () => {
  if (!useProxy() || proxySwitching) return;
  if (target === messageInput) { onChatFocus(); return; }
  // iOS refocused the proxy by itself (e.g. back from the background): restore this field's state
  target.classList.add('kb-focused');
  beginOther(target);
  startCaretLoop();
}));

// The HTML `autofocus` attribute can win the race against this script (field
// already focused before the wrapper above existed, so it never went through
// it). Give that case the same one-frame hide → fade-in, then lift. Runs once.
let initialFocusHandled = false;
function checkInitialFocus() {
  if (initialFocusHandled) return;
  if (document.activeElement === messageInput && useProxy()) {
    initialFocusHandled = true;
    focusProxy();            // autofocus landed on the visible input: move it to the proxy
    startKbWatch();
    liftForMessageInput();
    return;
  }
  if (document.activeElement === messageInput) {
    initialFocusHandled = true;
    messageInput.style.transition = 'none';
    messageInput.style.opacity = '0';
    requestAnimationFrame(() => {
      messageInput.style.transition = 'opacity 0.50s ease';
      messageInput.style.opacity = '1';
    });
    startKbWatch();
    liftForMessageInput();
  }
}
checkInitialFocus();
document.addEventListener('DOMContentLoaded', checkInitialFocus);
window.addEventListener('load', checkInitialFocus);

// ── BACKGROUND / FOREGROUND ────────────────────────────────────────────────
// Backgrounding the app makes iOS blur the input, which used to run the full
// reset below. rAF is paused while hidden, so on return the reset finished
// instantly (bar snapped down), THEN iOS natively refocused the input (visible,
// not via invisibleFocus) and we lifted again = the jump. Now a background blur
// is not treated as a real blur; on return we snap straight to the keyboard-up
// layout from whatever animation state we were in and hide the field while iOS
// refocuses it.
let lastBlurAt = -Infinity;
let bgRestore = false;
let bgSettleTimer = null;
const BG_BLUR_WINDOW = 400; // iOS can blur just before visibilitychange fires

function resetKeyboardUI() {
  clearTimeout(liftTimer);
  liftTo(0);

  isLifting = false;
  initialFocusHandled = false;
}

// Jump to the keyboard-up layout instantly, from ANY animation state.
function snapToKeyboardState(kb) {
  clearTimeout(liftTimer);
  liftTo(kb, { snap: true });
}

function restoreAfterBackground() {
  bgRestore = false;
  clearTimeout(bgSettleTimer);

  // Hide the field so iOS's native refocus is invisible (same idea as invisibleFocus).
  messageInput.style.transition = 'none';
  messageInput.style.opacity = '0';

  snapToKeyboardState(kbForOpen());
  window.scrollTo(0, 0);

  bgSettleTimer = setTimeout(() => {
    if (!chatFocused()) {
      // iOS did NOT refocus -> do the real reset now.
      resetKeyboardUI();
    }
    messageInput.style.transition = 'opacity 0.35s ease';
    messageInput.style.opacity = '1';
  }, 450);
}

function onChatBlur() {
  stopKbWatch();
  lastBlurAt = performance.now();
  hideCaretUI();
  // Blur fired while backgrounded -> not a real blur. Keep the layout as-is.
  if (document.visibilityState === 'hidden') { bgRestore = true; return; }
  resetKeyboardUI();
}
// In proxy mode the visible input is never the focused one, so its blur means nothing.
messageInput.addEventListener('blur', () => { if (useProxy()) return; onChatBlur(); });
[proxyIN, proxyTA].forEach(p => p && p.addEventListener('blur', (e) => {
  if (!useProxy() || proxySwitching) return;
  if (e.relatedTarget === messageInput) return;   // focus is bouncing back via the redirect above
  if (target === messageInput) { onChatBlur(); return; }
  if (document.visibilityState === 'hidden') return;   // backgrounded, not a real blur
  endSession(target);
}));

// Code that calls messageInput.blur() must still dismiss the keyboard in proxy mode.
const nativeBlur = HTMLElement.prototype.blur;
HTMLElement.prototype.blur = function () {
  if (proxyFocused() && this === target) return nativeBlur.call(proxyEl);
  return nativeBlur.call(this);
};

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') {
    const now = performance.now();
    if (chatFocused() || now - lastBlurAt < BG_BLUR_WINDOW) {
      bgRestore = true;
    }
  } else if (bgRestore) {
    restoreAfterBackground();
  }
});

window.addEventListener('pageshow', () => { if (bgRestore) restoreAfterBackground(); });

// ── 3. Auto-resize textarea ────────────────────────────────────────────────
// Actual growth of #messageInput is handled in script.js's own IIFE, which
// calls window._setInputGrowExtra() (defined above) directly whenever the
// height changes. No listener needed here — a second one here previously
// fought that one for the same element/event.

// ── 4. OTHER INPUTS — Universal Keyboard Lift (Live + Smooth) ────────────

document.addEventListener('touchstart', handleOtherInputPointer, { passive: false, capture: true });
document.addEventListener('mousedown', handleOtherInputPointer, { passive: false, capture: true });

function handleOtherInputPointer(e) {
  const input = e.target;
  if (input.tagName !== 'INPUT' && input.tagName !== 'TEXTAREA') return;
  if (input.id === 'messageInput' || isProxy(input)) return;
  if (NATIVE_KB && IS_ANDROID && !useProxy()) return;   // normal tap focus, lift comes from the app's keyboard height
  // iOS: EVERY input (email, password, search, ...) types through the proxy at the top.
  if (useProxy()) {
    if (!proxyEligible(input)) return;                          // checkboxes etc. stay native
    if (e.type === 'touchstart' && e.touches.length !== 1) return;
    e.preventDefault();
    if (proxyFocused() && target === input) return;             // caret / menu handled above
    const pt = e.touches ? e.touches[0] : e;
    if (IS_ANDROID && e.type === 'touchstart') {   // open on touchend (see proxyPointer)
      pendingOpen = { f: input, x: pt.clientX, y: pt.clientY, t: performance.now() };
      return;
    }
    focusProxy(indexFromPoint(pt.clientX, pt.clientY, input), input);
    return;
  }
  if (document.activeElement === input) return;

  e.preventDefault();

  const rect = input.getBoundingClientRect();

  // Same sequence programmatic focus now uses: hide → focus → fade in.
  otherPointerFocus = true;
  invisibleFocus(input, undefined, '0.15s');
  otherPointerFocus = false;

  const alreadyOpenKb = NATIVE_KB ? nativeKbPx : (window.visualViewport
    ? (window.innerHeight - window.visualViewport.height)
    : 0);

  if (alreadyOpenKb > 100) {
    otherInputKbHeight = alreadyOpenKb;
    liftOtherInput(input, otherInputKbHeight, rect);
  } else {
    const { container } = resolveLiftContainer(input);
    activeOtherInput = input;
    activeOtherContainer = container;
    activeOtherRect = rect;
  }
}

// Non-tap focus on other inputs (autofocus / .focus() from code): the
// prototype wrapper has already done the hide → focus → fade-in. Register the
// input exactly like the tap path does, so the resize handler lifts it once
// the keyboard height is known.
let otherPointerFocus = false;

document.addEventListener('focusin', (e) => {
  const input = e.target;
  if (input.tagName !== 'INPUT' && input.tagName !== 'TEXTAREA') return;
  if (input.id === 'messageInput' || isProxy(input)) return;
  if (useProxy()) return;
  if (otherPointerFocus || activeOtherInput === input) return;

  const rect = input.getBoundingClientRect();
  const alreadyOpenKb = NATIVE_KB ? nativeKbPx : (window.visualViewport
    ? (window.innerHeight - window.visualViewport.height)
    : 0);

  if (alreadyOpenKb > 100) {
    otherInputKbHeight = alreadyOpenKb;
    liftOtherInput(input, otherInputKbHeight, rect);
  } else {
    const { container } = resolveLiftContainer(input);
    activeOtherInput = input;
    activeOtherContainer = container;
    activeOtherRect = rect;
  }
});

document.addEventListener('focusout', (e) => {
  const input = e.target;
  if (input.tagName !== 'INPUT' && input.tagName !== 'TEXTAREA') return;
  if (input.id === 'messageInput' || isProxy(input)) return;
  if (useProxy()) return;   // proxy mode ends the session from the proxy's own blur
  dropOtherInput();
});

// A field got native focus anyway (label tap, autofill, Tab, autofocus): move it to the proxy.
document.addEventListener('focusin', (e) => {
  const el = e.target;
  if (!useProxy() || internalFocus || proxySwitching || el === messageInput || !proxyEligible(el)) return;
  focusProxy(undefined, el);
}, true);
(function redirectInitialOther() {
  const run = () => {
    const a = document.activeElement;
    if (useProxy() && a && a !== messageInput && proxyEligible(a)) focusProxy(undefined, a);
  };
  run();
  document.addEventListener('DOMContentLoaded', run);
  window.addEventListener('load', run);
})();

// ── 5. Scroll tracking ───────────────────────────────────────────────────

chatMessages.addEventListener('scroll', () => {
  const nearBottom = chatMessages.scrollHeight - chatMessages.scrollTop - chatMessages.clientHeight < 5;
  isAtBottom = nearBottom;
});

// ── 6. Touch rubber-band ─────────────────────────────────────────────────

let touchStartY = 0;
let isBouncing = false;

chatMessages.addEventListener('touchstart', (e) => {
  if (!chatFocused()) return;
  touchStartY = e.touches[0].clientY;
}, { passive: true });

chatMessages.addEventListener('touchmove', (e) => {
  if (NATIVE_KB || !chatFocused()) return;
  const deltaY = e.touches[0].clientY - touchStartY;
  isAtBottom = distFromBottom() < PIN_TOLERANCE;

  if (isAtBottom && deltaY < 0) {
    e.preventDefault();
    chatMessages.style.transform = `translateY(${deltaY * 0.25}px)`;
    isBouncing = true;
  }
}, { passive: false });

chatMessages.addEventListener('touchend', () => {
  if (!chatFocused()) return;
  if (isBouncing) {
    chatMessages.style.transition = 'transform 0.4s cubic-bezier(0.25, 0.46, 0.45, 0.94)';
    chatMessages.style.transform = 'translateY(0)';
    setTimeout(() => { chatMessages.style.transition = ''; }, 400);
    isBouncing = false;
  }
});

// ── 7. Mouse wheel at bottom ───────────────────────────────────────────────

let wheelTimer = null;

chatMessages.addEventListener('wheel', (e) => {
  if (NATIVE_KB) return;
  if (isAtBottom && e.deltaY > 0) {
    e.preventDefault();
  }
  clearTimeout(wheelTimer);
  wheelTimer = setTimeout(() => {
    if (isAtBottom) {
      chatMessages.scrollTo({ top: chatMessages.scrollHeight, behavior: 'smooth' });
    }
  }, 400);
}, { passive: false });

// ── 8. Prevent body scroll when keyboard open ──────────────────────────────

let keyboardOpen = false;

document.addEventListener('focusin', (e) => {
  if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') {
    keyboardOpen = true;
  }
});

document.addEventListener('focusout', (e) => {
  if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') {
    keyboardOpen = false;
  }
});

document.addEventListener('touchmove', (e) => {
  if (NATIVE_KB || !keyboardOpen) return;

  if (chatMessages.contains(e.target)) return;

  let el = e.target;
  while (el && el !== document.body) {
    const style = window.getComputedStyle(el);
    const isScrollable = (style.overflowY === 'auto' || style.overflowY === 'scroll') && el.scrollHeight > el.clientHeight;
    if (isScrollable) return;
    el = el.parentElement;
  }
  e.preventDefault();
}, { passive: false });

// ── 9. Fix visualViewport scroll offset ───────────────────────────────────
// (No position:fixed anywhere in this file. The CSS lock above leaves the document
// nothing to scroll; this section only cancels the visual-viewport PAN, which CSS
// cannot stop.)

// iOS scrolls the whole page to "reveal" the focused field whenever the keyboard
// changes shape (emoji toggle, QuickType bar appearing/disappearing). That is the
// header sliding up into the status bar. The page is NEVER supposed to scroll, so
// pin it to 0 every frame while a field is focused, and instantly on every scroll
// event (scroll events fire before the next paint, so the shift is never drawn).
(function pageLock() {
  if (window.AsklyNativeKB) return;   // iOS-only page pinning
  const vv = window.visualViewport;
  const fieldFocused = () => isTextField(document.activeElement);
  // iOS can also PAN the visual viewport (vv.offsetTop/Left) without scrolling the
  // page at all; scrollTo cannot undo that, and it is what drags the header up a
  // few px when the emoji keyboard opens. Cancel it exactly: move the body by the
  // pan amount in the opposite direction, so it stays glued to what is visible.
  // Uses the standalone `translate` property so it composes with any transform the
  // rail layout already puts on body instead of overwriting it.
  // Only trust vv.offsetTop/Left while a field is focused or the keyboard is still
  // closing. Newer iOS versions report these late and sometimes leave a stale value
  // behind after the keyboard is gone; applying that would shift the whole page.
  let holdUntil = 0;
  const tracking = () => fieldFocused() || performance.now() < holdUntil;
  let lastPan = '';
  function counterPan() {
    const on = vv && tracking();
    const x = on ? Math.max(0, vv.offsetLeft) : 0, y = on ? Math.max(0, vv.offsetTop) : 0;
    const v = (x || y) ? x + 'px ' + y + 'px' : '';
    if (v !== lastPan) { lastPan = v; document.body.style.translate = v; }
  }
  function pin() {
    counterPan();
    if (window.scrollY !== 0 || window.scrollX !== 0) window.scrollTo(0, 0);
    const se = document.scrollingElement;
    if (se && (se.scrollTop || se.scrollLeft)) { se.scrollTop = 0; se.scrollLeft = 0; }
    if (document.body.scrollTop) document.body.scrollTop = 0;
  }
  // After blur the keyboard is still animating away and iOS is still un-panning the
  // viewport. The counter-pan must keep following it every frame until it is back at 0,
  // otherwise the body stays translated by the old pan and the whole page drops down
  // until a late viewport event snaps it back (the "everything scrolls down" glitch).
  let raf = null;
  function loop() {
    raf = null;
    if (!tracking()) { pin(); return; }   // final pin clears the translate
    pin();
    raf = requestAnimationFrame(loop);
  }
  document.addEventListener('focusout', () => {
    holdUntil = performance.now() + 900;
    start();
  });
  function start() { if (!raf) raf = requestAnimationFrame(loop); }

  window.addEventListener('scroll', () => { if (fieldFocused()) pin(); }, { passive: true });
  if (vv) {
    vv.addEventListener('scroll', () => { counterPan(); if (fieldFocused() || vv.offsetTop > 0) pin(); });
    vv.addEventListener('resize', () => { counterPan(); if (fieldFocused()) { pin(); start(); } });
  }
  document.addEventListener('focusin', start);
  document.addEventListener('touchend', () => { if (fieldFocused()) start(); }, { passive: true });
  start();
})();


// ── 10. SOFT KEYBOARD → LIFT ENGINE ───────────────────────────────────────
// The soft keyboard fires 'askly-softkb' { open, height, reason } whenever it opens,
// closes, moves to another field, or changes size (window dragged in Split
// View, rotation, ...). height = full keyboard height incl. bottom safe area.
window.addEventListener('askly-softkb', (e) => {
  const { open, height } = e.detail || {};
  const el = document.activeElement;

  if (open) {
    if (el === messageInput) {
      liftTo(height);
    } else if (isTextField(el)) {
      otherInputKbHeight = height;
      // Reuse the rect from before the first lift so a resize doesn't compound.
      liftOtherInput(el, height, activeOtherInput === el ? activeOtherRect : undefined);
    }
    return;
  }

  // Closed while the field is still focused (e.g. rotated out of tablet mode).
  // A normal close goes through blur/focusout, which already reset everything.
  if (el === messageInput) resetKeyboardUI();
  else if (activeOtherInput) dropOtherInput();
});

