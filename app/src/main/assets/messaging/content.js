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
  try {
    var kbPort = browser.runtime.connect();
    kbPort.onMessage.addListener(function (m) {
      if (!m || m.type !== "keyboard") return;
      var h = Math.max(0, +m.height || 0);
      document.documentElement.style.setProperty("--native-kb-h", h + "px");
      window.dispatchEvent(new window.CustomEvent("askly-native-kb", {
        detail: cloneInto({ height: h, open: h > 0 }, window)
      }));
    });
  } catch (e) {}
})();
