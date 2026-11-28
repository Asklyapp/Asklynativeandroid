// Forwards messages from the page bridge (content.js) to the Android app,
// and keyboard-height messages from the Android app back to the page.
browser.runtime.onMessage.addListener((msg) => {
  try {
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
try {
  var nativePort = browser.runtime.connectNative("browser");
  nativePort.onMessage.addListener((m) => {
    lastNative = m;
    contentPorts.forEach((p) => { try { p.postMessage(m); } catch (e) {} });
  });
} catch (e) {}
