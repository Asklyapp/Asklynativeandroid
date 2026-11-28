// Forwards messages from the page bridge (content.js) to the Android app,
// and keyboard-height messages from the Android app back to the page.
browser.runtime.onMessage.addListener((msg) => {
  try {
    if (msg && msg.type === "getKeyboard") {
      // Request/response path (no port needed): the app answers with the current height.
      return browser.runtime.sendNativeMessage("browser", msg).catch(() => null);
    }
    browser.runtime.sendNativeMessage("browser", msg).catch(() => {});
  } catch (e) {}
});

// App -> page: one native port, fanned out to every content-script port.
var contentPorts = new Set();
var lastNative = null;
browser.runtime.onConnect.addListener((p) => {
  contentPorts.add(p);
  p.onDisconnect.addListener(() => { contentPorts.delete(p); });
  if (lastNative) { try { p.postMessage(lastNative); } catch (e) {} }
});

// The app registers its side of the port a moment AFTER this script starts, so the first
// connectNative() can be refused. Keep retrying, and reconnect if the port ever drops.
var nativePort = null;
var retryTimer = null;
function connectNativePort() {
  clearTimeout(retryTimer);
  try {
    var port = browser.runtime.connectNative("browser");
    nativePort = port;
    port.onMessage.addListener((m) => {
      lastNative = m;
      contentPorts.forEach((p) => { try { p.postMessage(m); } catch (e) {} });
    });
    port.onDisconnect.addListener(() => {
      if (nativePort === port) nativePort = null;
      retryTimer = setTimeout(connectNativePort, 500);
    });
  } catch (e) {
    retryTimer = setTimeout(connectNativePort, 500);
  }
}
connectNativePort();
