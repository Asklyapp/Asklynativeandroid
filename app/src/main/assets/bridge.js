// Injected by the app's local server at the very top of every HTML page it
// serves (document start). WPE WebKit has no extension / JS-interface API, so
// messages to the app go through window.prompt("__askly__", json), which the
// app intercepts and answers immediately. Pages from other origins never get
// this script, and the app ignores prompts that don't come from 127.0.0.1.
(function () {
  if (window.__asklyBridge) return;
  window.__asklyBridge = true;

  function send(msg) {
    try { window.prompt("__askly__", JSON.stringify(msg)); } catch (e) {}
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
  // WPE WebKit for Android has no file-chooser callback yet, so we open the
  // Android picker ourselves. The app serves the chosen files from
  // /__picked/<id> and we turn them into real File objects here.
  var pendingInput = null;

  document.addEventListener("click", function (e) {
    var t = e.target;
    if (!t || t.tagName !== "INPUT" || t.type !== "file") return;
    e.preventDefault();
    pendingInput = t;
    send({ type: "pickFiles", multiple: !!t.multiple, accept: t.accept || "" });
  }, true);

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
