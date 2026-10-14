// Injected by the app's local server at the very top of every HTML page it
// serves (document start). WPE WebKit has no extension / JS-interface API, so
// messages to the app are sent as a GET to the app's own local server
// (/__bridge?t=TOKEN&m=JSON). The token is random per launch and only injected
// into pages the app itself served, so other pages / apps can't use it.
(function () {
  if (window.__asklyBridge) return;
  window.__asklyBridge = true;

  var TOKEN = "__ASKLY_TOKEN__";

  // Keyboard: tell the app when a text field gets / loses focus so it can show / hide the keyboard.
  (function () {
    function editable(el) {
      if (!el || el.nodeType !== 1) return false;
      var t = el.tagName;
      if (t === "TEXTAREA") return !el.readOnly && !el.disabled;
      if (t === "INPUT") {
        var ty = (el.type || "text").toLowerCase();
        if (/^(button|submit|reset|checkbox|radio|file|image|range|color|hidden)$/.test(ty)) return false;
        return !el.readOnly && !el.disabled;
      }
      return !!el.isContentEditable;
    }
    document.addEventListener("focusin", function (e) {
      if (editable(e.target)) send({ type: "keyboard", show: true });
    }, true);
    document.addEventListener("focusout", function () {
      setTimeout(function () {
        if (!editable(document.activeElement)) send({ type: "keyboard", show: false });
      }, 150);
    }, true);
  })();

  // Every same-origin worker script is requested with ?__fsw=TOKEN so the local server can
  // prepend fs-shim.js (working createSyncAccessHandle backed by real device storage).
  (function () {
    var NW = window.Worker;
    if (!NW) return;
    function rewrite(url) {
      try {
        var u = new URL(String(url), document.baseURI);
        if (u.origin === location.origin && /\.m?js$/i.test(u.pathname)) {
          u.searchParams.set("__fsw", TOKEN);
          return u.href;
        }
      } catch (e) {}
      return url;
    }
    window.Worker = class extends NW {
      constructor(url, opts) { super(rewrite(url), opts); }
    };
  })();

  function send(msg) {
    try {
      fetch("/__bridge?t=" + TOKEN + "&m=" + encodeURIComponent(JSON.stringify(msg)), { cache: "no-store" })
        .catch(function () {});
    } catch (e) {}
  }

  function clone(value) {
    try { return JSON.parse(JSON.stringify(value)); } catch (e) { return null; }
  }

  // Same as iOS: window.updateNativeApp()
  window.updateNativeApp = function () {
    send({ type: "updateNativeApp" });
  };

  // Same as iOS: window.triggerHapticPattern([{ type, style, intensity, delay }, ...])
  window.triggerHapticPattern = function (pattern) {
    var p = clone(pattern);
    if (!p) return;
    send({ type: "triggerHapticPattern", pattern: p });
  };

  // Android only:
  //   setSystemBars("#101010")                    -> status + navigation bar
  //   setSystemBars("#101010", "#000000")         -> status, navigation
  //   setSystemBars({ statusBar, navigationBar, statusIcons, navigationIcons })
  window.setSystemBars = function (a, b) {
    var msg = { type: "setSystemBars" };
    if (typeof a === "string") {
      msg.statusBar = a;
      msg.navigationBar = typeof b === "string" ? b : a;
    } else {
      var o = clone(a);
      if (!o) return;
      msg.statusBar = o.statusBar;
      msg.navigationBar = o.navigationBar;
      msg.statusIcons = o.statusIcons;
      msg.navigationIcons = o.navigationIcons;
    }
    send(msg);
  };

  // ---- <input type="file"> ------------------------------------------------
  // This WPE WebKit has no file-chooser callback, so we open the
  // Android picker ourselves. The app serves the chosen files from
  // /__picked/<id> and we turn them into real File objects here.
  var pendingInput = null;

  document.addEventListener("click", function (e) {
    var t = e.target;
    if (!t || t.tagName !== "INPUT" || t.type !== "file") return;
    e.preventDefault();
    pendingInput = t;
    send({ type: "pickFiles", multiple: !!t.multiple, accept: t.accept || "" });
    waitForPick();
  }, true);

  // This engine has no evaluateJavascript(), so the app can't call us back.
  // Instead we poll the app's local server until the picker has finished
  // (an empty list means the user cancelled).
  function waitForPick() {
    var tries = 0;
    (function tick() {
      if (!pendingInput || tries++ > 600) { pendingInput = null; return; }
      fetch("/__pick_result?t=" + TOKEN, { cache: "no-store" })
        .then(function (r) { return r.status === 200 ? r.json() : null; })
        .then(function (list) {
          if (list === null) { setTimeout(tick, 400); return; }
          if (list.length) window.__asklyPicked(list);
          else pendingInput = null;
        })
        .catch(function () { setTimeout(tick, 800); });
    })();
  }

  window.__asklyPicked = function (list) {
    var input = pendingInput;
    pendingInput = null;
    if (!input || !list || !list.length) return;
    Promise.all(list.map(function (f) {
      return fetch(f.url).then(function (r) { return r.blob(); }).then(function (b) {
        return new File([b], f.name, { type: f.type || b.type });
      });
    })).then(function (files) {
      var dt = new DataTransfer();
      files.forEach(function (f) { dt.items.add(f); });
      input.files = dt.files;
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.dispatchEvent(new Event("change", { bubbles: true }));
    }).catch(function () {});
  };
})();
