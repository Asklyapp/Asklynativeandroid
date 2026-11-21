// Forwards messages from the page bridge (content.js) to the Android app.
browser.runtime.onMessage.addListener((msg) => {
  try {
    browser.runtime.sendNativeMessage("browser", msg).catch(() => {});
  } catch (e) {}
});
