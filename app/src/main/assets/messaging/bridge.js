// Injected into every page of the app origin at document start (see MainActivity).
// Defines the same window functions as the iOS app, plus setSystemBars (Android only).
// Page -> app: window.AsklyBridge (a Java object added by the app).
// App -> page: the app calls window.__asklyNative(state) with the keyboard height + bar sizes.
(function () {
  if (window.__asklyBridgeInstalled) return;
  var B = window.AsklyBridge;
  if (!B) return;
  window.__asklyBridgeInstalled = true;

  function send(msg) {
    try { B.post(JSON.stringify(msg)); } catch (e) {}
  }
  function clone(v) {
    try { return JSON.parse(JSON.stringify(v)); } catch (e) { return null; }
  }

  // Service workers are disabled in the app. The app blocks them natively; this makes the page's
  // own register() calls fail quietly and removes any worker / cache left by older versions.
  try {
    var sw = navigator.serviceWorker;
    if (sw) {
      var off = function () { return Promise.reject(new DOMException("Service workers are disabled in the app", "SecurityError")); };
      Object.defineProperty(sw, "register", { value: off, configurable: true });
      Object.defineProperty(sw, "getRegistrations", { value: function () { return Promise.resolve([]); }, configurable: true });
      Object.defineProperty(sw, "getRegistration", { value: function () { return Promise.resolve(undefined); }, configurable: true });
      Object.defineProperty(sw, "controller", { value: null, configurable: true });
    }
  } catch (e) {}

  window.updateNativeApp = function () { send({ type: "updateNativeApp" }); };

  window.triggerHapticPattern = function (pattern) {
    var p = clone(pattern);
    if (!p) return;
    send({ type: "triggerHapticPattern", pattern: p });
  };

  //   setSystemBars("#101010")  |  setSystemBars("#101010", "#000000")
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

  // Notifications (WebView has no Notification API):
  //   AsklyNotifications.isEnabled()      -> true/false (permission + system switch)
  //   AsklyNotifications.request()        -> Promise<boolean>; system prompt, or opens settings
  //                                          if the user already denied it for good
  //   AsklyNotifications.openSettings()   -> opens this app's notification settings
  var notifResolvers = [];
  window.__asklyNotifResult = function (ok) {
    var r = notifResolvers; notifResolvers = [];
    r.forEach(function (f) { try { f(!!ok); } catch (e) {} });
  };
  window.AsklyNotifications = {
    isEnabled: function () { try { return !!B.notificationsEnabled(); } catch (e) { return false; } },
    request: function () {
      return new Promise(function (resolve) {
        notifResolvers.push(resolve);
        try { B.requestNotifications(); } catch (e) { window.__asklyNotifResult(false); }
      });
    },
    openSettings: function () { try { B.openNotificationSettings(); } catch (e) {} }
  };

  // Tells the web app to use the native keyboard height instead of the viewport size.
  window.AsklyNativeKB = true;

  var lastH = -1;
  function deliverKb(h) {
    h = Math.max(0, +h || 0);
    if (h === lastH) return;
    lastH = h;
    document.documentElement.style.setProperty("--native-kb-h", h + "px");
    window.dispatchEvent(new CustomEvent("askly-native-kb", { detail: { height: h, open: h > 0 } }));
  }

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
    window.AsklyNativeInsets = { top: i.top, bottom: i.bottom, left: i.left, right: i.right };
    window.dispatchEvent(new CustomEvent("askly-native-insets", {
      detail: { top: i.top, bottom: i.bottom, left: i.left, right: i.right, keyboardOpen: kb }
    }));
  }

  function deliverState(m) {
    if (!m) return;
    deliverInsets(m);
    if (typeof m.height === "number") deliverKb(m.height);
  }

  // Channel 1: the app pushes every change.
  window.__asklyNative = function (m) { deliverState(m); };

  // Channel 2: ask the app (synchronous, instant). Used at startup and while typing.
  function pull() {
    try { deliverState(JSON.parse(B.getState())); } catch (e) {}
  }
  function fieldFocused() {
    var a = document.activeElement;
    return !!a && (a.tagName === "INPUT" || a.tagName === "TEXTAREA");
  }
  var pollT = null;
  function poll() {
    pollT = null;
    pull();
    if (fieldFocused() || lastH > 0) pollT = setTimeout(poll, 120);
  }
  function startPoll() { if (!pollT) pollT = setTimeout(poll, 0); }
  document.addEventListener("focusin", startPoll, true);
  document.addEventListener("focusout", startPoll, true);
  [0, 300, 1000, 2500].forEach(function (d) { setTimeout(startPoll, d); });
  pull();

  // Blob / data downloads: WebView can't download blob: URLs by itself, so the app asks the
  // page to read the blob and hand the bytes back. Called by the app, not by your code.
  window.__asklyFetchBlob = function (url, name) {
    var x = new XMLHttpRequest();
    x.open("GET", url, true);
    x.responseType = "blob";
    x.onload = function () {
      var blob = x.response;
      var r = new FileReader();
      r.onloadend = function () {
        var s = String(r.result || "");
        var comma = s.indexOf(",");
        try { B.saveBlob(comma >= 0 ? s.substring(comma + 1) : "", blob.type || "", name || ""); } catch (e) {}
      };
      r.readAsDataURL(blob);
    };
    x.onerror = function () { try { B.saveBlob("", "", ""); } catch (e) {} };
    x.send();
  };
})();
