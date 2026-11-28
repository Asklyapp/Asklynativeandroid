// Runs at document start on the local app origin and defines the same
// window functions the iOS app injects, plus setSystemBars (Android only).
(function () {
  function send(msg) {
    try { browser.runtime.sendMessage(msg).catch(function () {}); } catch (e) {}
  }

  function clone(value) {
    try { return JSON.parse(JSON.stringify(value)); } catch (e) { return null; }
  }

  // Same as iOS: window.updateNativeApp()
  exportFunction(function () {
    send({ type: "updateNativeApp" });
  }, window, { defineAs: "updateNativeApp" });

  // Same as iOS: window.triggerHapticPattern([{ type, style, intensity, delay }, ...])
  exportFunction(function (pattern) {
    var p = clone(pattern);
    if (!p) return;
    send({ type: "triggerHapticPattern", pattern: p });
  }, window, { defineAs: "triggerHapticPattern" });

  // Android only:
  //   setSystemBars("#101010")                    -> status + navigation bar
  //   setSystemBars("#101010", "#000000")         -> status, navigation
  //   setSystemBars({ statusBar, navigationBar, statusIcons, navigationIcons })
  exportFunction(function (a, b) {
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
  }, window, { defineAs: "setSystemBars" });

  // App -> page: the app opens the keyboard over the web view and reports its height here.
  // window.AsklyNativeKB tells the web app to use this instead of the viewport size.
  window.wrappedJSObject.AsklyNativeKB = true;

  var lastH = -1;
  function deliver(h) {
    h = Math.max(0, +h || 0);
    if (h === lastH) return;
    lastH = h;
    document.documentElement.style.setProperty("--native-kb-h", h + "px");
    window.dispatchEvent(new window.CustomEvent("askly-native-kb", {
      detail: cloneInto({ height: h, open: h > 0 }, window)
    }));
  }

  // Channel 1: pushed by the app through a port (instant).
  try {
    var kbPort = browser.runtime.connect();
    kbPort.onMessage.addListener(function (m) {
      if (m && m.type === "keyboard") deliver(m.height);
    });
  } catch (e) {}

  // Channel 2: ask the app. Works even if the port never connects. Only runs while a text
  // field is focused (or the keyboard is still up), so it costs nothing the rest of the time.
  function fieldFocused() {
    var a = document.activeElement;
    return !!a && (a.tagName === "INPUT" || a.tagName === "TEXTAREA");
  }
  var pollT = null;
  function poll() {
    pollT = null;
    try {
      browser.runtime.sendMessage({ type: "getKeyboard" }).then(function (r) {
        if (r && typeof r.height === "number") deliver(r.height);
      }, function () {});
    } catch (e) {}
    if (fieldFocused() || lastH > 0) pollT = setTimeout(poll, 120);
  }
  function startPoll() { if (!pollT) pollT = setTimeout(poll, 0); }
  document.addEventListener("focusin", startPoll, true);
  document.addEventListener("focusout", startPoll, true);
  if (fieldFocused()) startPoll();
})();
