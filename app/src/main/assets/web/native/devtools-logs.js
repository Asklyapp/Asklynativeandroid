/* Askly dev tools: log viewer.
   NOT loaded normally. script.js loads this file only after "Dev-tools=logs" is typed in the search bar.
   Adds a draggable gear button; tap it to open the logs. Logs are captured from the moment this loads. */
(function () {
  if (window.__asklyDevLogs) { try { window.__asklyDevLogs.show(); } catch (e) {} return; }

  var MAX = 2000, logs = [], panel = null, listEl = null, filter = 'all';
  var t0 = Date.now();

  function str(v) {
    if (typeof v === 'string') return v;
    if (v instanceof Error) return (v.stack || (v.name + ': ' + v.message));
    try { return JSON.stringify(v, function (k, x) { return typeof x === 'function' ? '[fn]' : x; }); }
    catch (e) { try { return String(v); } catch (e2) { return '[unprintable]'; } }
  }
  function add(level, args) {
    var parts = [];
    for (var i = 0; i < args.length; i++) parts.push(str(args[i]));
    var e = { t: Date.now(), level: level, msg: parts.join(' ') };
    logs.push(e);
    if (logs.length > MAX) logs.shift();
    if (listEl) append(e);
  }

  // ---- capture ----
  ['log', 'info', 'warn', 'error', 'debug'].forEach(function (lv) {
    var orig = console[lv];
    console[lv] = function () {
      add(lv, arguments);
      try { return orig.apply(console, arguments); } catch (e) {}
    };
  });
  window.addEventListener('error', function (ev) {
    add('error', ['Uncaught: ' + ev.message + ' (' + (ev.filename || '').split('/').pop() + ':' + ev.lineno + ':' + ev.colno + ')']);
  });
  window.addEventListener('unhandledrejection', function (ev) {
    add('error', ['Unhandled promise rejection: ', ev.reason]);
  });

  // ---- device info (the first thing in the log) ----
  function envInfo() {
    var cs = getComputedStyle(document.documentElement);
    var o = {
      app: typeof APP_VERSION !== 'undefined' ? APP_VERSION : '?',
      ua: navigator.userAgent,
      secureContext: window.isSecureContext,
      opfs: !!(navigator.storage && navigator.storage.getDirectory),
      sharedArrayBuffer: typeof SharedArrayBuffer !== 'undefined',
      androidBridge: !!window.AsklyBridge,
      setSystemBars: typeof window.setSystemBars === 'function',
      nativeAppClass: document.documentElement.classList.contains('native-app'),
      navBottomVar: (cs.getPropertyValue('--native-nav-bottom') || '').trim() || '(not set)',
      viewport: innerWidth + 'x' + innerHeight + ' @' + devicePixelRatio + 'x',
      screen: screen.width + 'x' + screen.height,
      online: navigator.onLine,
      nativeKB: !!window.AsklyNativeKB,
      kbEngineLoaded: typeof window._setInputGrowExtra === 'function',
      kbHeightVar: (cs.getPropertyValue('--native-kb-h') || '').trim() || '(none yet)',
      notifSupported: typeof _notifSupported === 'function' ? _notifSupported() : '?',
      notifPermission: typeof _notifPermission === 'function' ? _notifPermission() : '?'
    };
    return o;
  }
  add('info', ['[devtools] logging started. Device: ', envInfo()]);

  // ---- UI ----
  var COL = { log: '#d0d0d0', info: '#7fb8ff', debug: '#9a9a9a', warn: '#ffcf5c', error: '#ff6b6b' };
  function mk(tag, css, text) { var e = document.createElement(tag); if (css) e.style.cssText = css; if (text != null) e.textContent = text; return e; }
  function stamp(t) { return ((t - t0) / 1000).toFixed(2) + 's'; }

  function append(e) {
    if (filter !== 'all' && e.level !== filter) return;
    var row = mk('div', 'padding:6px 10px;border-bottom:1px solid #222;font:12px/1.35 ui-monospace,Menlo,monospace;white-space:pre-wrap;word-break:break-word;color:' + (COL[e.level] || '#ddd'));
    row.textContent = stamp(e.t) + '  ' + e.level.toUpperCase() + '  ' + e.msg;
    var stick = listEl.scrollTop + listEl.clientHeight >= listEl.scrollHeight - 40;
    listEl.appendChild(row);
    if (stick) listEl.scrollTop = listEl.scrollHeight;
  }
  function render() {
    listEl.textContent = '';
    logs.forEach(append);
    listEl.scrollTop = listEl.scrollHeight;
  }
  function text() {
    return logs.map(function (e) { return stamp(e.t) + '  ' + e.level.toUpperCase() + '  ' + e.msg; }).join('\n');
  }
  function copy() {
    var s = text();
    function fallback() {
      var ta = mk('textarea', 'position:fixed;top:0;left:0;opacity:0'); ta.value = s;
      document.body.appendChild(ta); ta.select();
      try { document.execCommand('copy'); } catch (e) {}
      ta.remove();
    }
    try { navigator.clipboard.writeText(s).catch(fallback); } catch (e) { fallback(); }
    flash('Copied ' + logs.length + ' lines');
  }
  var toast = null;
  function flash(m) {
    if (!toast) { toast = mk('div', 'position:absolute;left:50%;bottom:24px;transform:translateX(-50%);background:#fff;color:#000;border-radius:16px;padding:8px 14px;font:13px system-ui;opacity:0;transition:opacity .2s'); }
    toast.textContent = m; panel.appendChild(toast); toast.style.opacity = '1';
    setTimeout(function () { toast.style.opacity = '0'; }, 1400);
  }

  function btn(label, fn, active) {
    var b = mk('button', 'border:0;border-radius:14px;padding:7px 12px;margin-right:6px;font:600 13px system-ui;color:' + (active ? '#000' : '#fff') + ';background:' + (active ? '#fff' : '#2c2c2e'), label);
    b.onclick = fn; return b;
  }

  function build() {
    panel = mk('div', 'position:fixed;inset:0;z-index:2147483646;background:#000;display:none;flex-direction:column;padding-top:env(safe-area-inset-top,0px);');
    var bar = mk('div', 'display:flex;align-items:center;flex-wrap:wrap;gap:6px 0;padding:10px 10px 8px;border-bottom:1px solid #222');
    var title = mk('div', 'flex:1 1 100%;color:#fff;font:700 16px system-ui;margin-bottom:4px', 'Logs');
    bar.appendChild(title);
    ['all', 'warn', 'error'].forEach(function (f) {
      bar.appendChild(btn(f, function () { filter = f; build_bar(); render(); }, filter === f));
    });
    bar.appendChild(btn('Wrapper: ' + (document.documentElement.classList.contains('native-app') ? 'on' : 'off'), function () {
      var on = document.documentElement.classList.toggle('native-app');
      add('info', ['[devtools] nav-bar wrapper turned ' + (on ? 'ON' : 'OFF')]);
      build_bar(); render();
    }));
    bar.appendChild(btn('Copy', copy));
    bar.appendChild(btn('Clear', function () { logs.length = 0; render(); }));
    bar.appendChild(btn('Close', hide));
    panel.appendChild(bar);
    listEl = mk('div', 'flex:1;overflow-y:auto;-webkit-overflow-scrolling:touch;padding-bottom:calc(16px + env(safe-area-inset-bottom,0px))');
    panel.appendChild(listEl);
    document.body.appendChild(panel);
    panel._bar = bar;
  }
  function build_bar() { var old = panel; panel = null; old.remove(); build(); panel.style.display = 'flex'; }
  function show() { if (!panel) build(); panel.style.display = 'flex'; render(); }
  function hide() { if (panel) panel.style.display = 'none'; }

  // gear button (draggable, so it can be moved off whatever it covers)
  var gear = mk('button', 'position:fixed;z-index:2147483645;top:calc(env(safe-area-inset-top,0px) + 70px);right:10px;width:44px;height:44px;border-radius:22px;border:1px solid rgba(255,255,255,.25);background:rgba(28,28,30,.92);color:#fff;font-size:22px;line-height:1;padding:0;touch-action:none');
  gear.textContent = '\u2699\uFE0F';
  gear.setAttribute('aria-label', 'Dev tools: logs');
  var drag = null;
  gear.addEventListener('pointerdown', function (e) {
    var r = gear.getBoundingClientRect();
    drag = { dx: e.clientX - r.left, dy: e.clientY - r.top, x: e.clientX, y: e.clientY, moved: false };
    try { gear.setPointerCapture(e.pointerId); } catch (x) {}
  });
  gear.addEventListener('pointermove', function (e) {
    if (!drag) return;
    if (Math.abs(e.clientX - drag.x) + Math.abs(e.clientY - drag.y) > 8) drag.moved = true;
    if (drag.moved) {
      gear.style.left = Math.max(0, Math.min(innerWidth - 44, e.clientX - drag.dx)) + 'px';
      gear.style.top = Math.max(0, Math.min(innerHeight - 44, e.clientY - drag.dy)) + 'px';
      gear.style.right = 'auto';
    }
  });
  gear.addEventListener('pointerup', function () { var d = drag; drag = null; if (d && !d.moved) show(); });
  document.body.appendChild(gear);

  window.__asklyDevLogs = { show: show, hide: hide, logs: logs };
  console.info('[devtools] gear added. Tap it to open the logs.');
})();
