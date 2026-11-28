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

  // System bar sizes (dp == CSS px). The app draws nothing at the bottom: the page reserves the space.
  //   CSS:  padding-bottom: var(--native-nav-bottom, 0px)   (0 while the keyboard is open)
  //   JS:   window.AsklyNativeInsets = {top,bottom,left,right}; event "askly-native-insets"
  var lastIns = "";
  function deliverInsets(m) {
    var i = m && m.insets;
    if (!i) return;
    var kb = (m.height || 0) > 0;
    var key = JSON.stringify([i, kb]);
    if (key === lastIns) return;
    lastIns = key;
    var st = document.documentElement.style;
    st.setProperty("--native-nav-bottom", (kb ? 0 : i.bottom) + "px");
    st.setProperty("--native-inset-bottom", i.bottom + "px");
    st.setProperty("--native-inset-top", i.top + "px");
    st.setProperty("--native-inset-left", i.left + "px");
    st.setProperty("--native-inset-right", i.right + "px");
    window.wrappedJSObject.AsklyNativeInsets = cloneInto(i, window);
    window.dispatchEvent(new window.CustomEvent("askly-native-insets", {
      detail: cloneInto({ top: i.top, bottom: i.bottom, left: i.left, right: i.right, keyboardOpen: kb }, window)
    }));
  }
  function deliverState(m) {
    if (!m) return;
    deliverInsets(m);
    if (typeof m.height === "number") deliver(m.height);
  }

  // Channel 1: pushed by the app through a port (instant).
  try {
    var kbPort = browser.runtime.connect();
    kbPort.onMessage.addListener(function (m) {
      if (!m) return;
      if (m.type === "keyboard") deliverState(m);
      else if (m.type === "back") {
        // Hardware/3-button Back: JS decides. In your page:
        //   window.addEventListener("askly-native-back", e => { if (chatOpen) { closeChat(); e.preventDefault(); } });
        var ev = new window.CustomEvent("askly-native-back", { cancelable: true });
        var notHandled = window.dispatchEvent(ev);
        try { browser.runtime.sendMessage({ type: "backResult", handled: !notHandled }); } catch (e) {}
      }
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
        deliverState(r);
      }, function () {});
    } catch (e) {}
    if (fieldFocused() || lastH > 0) pollT = setTimeout(poll, 120);
  }
  function startPoll() { if (!pollT) pollT = setTimeout(poll, 0); }
  document.addEventListener("focusin", startPoll, true);
  document.addEventListener("focusout", startPoll, true);
  if (fieldFocused()) startPoll();

  // Fetch the bar sizes at startup too, in case the port connects late.
  [0, 300, 1000, 2500].forEach(function (d) { setTimeout(startPoll, d); });
})();
