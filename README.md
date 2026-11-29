# Askly – Android wrapper

Android version of the iOS wrapper. Same behaviour: downloads the files listed in
`native-requirements.json` on first launch, then runs the app from the device.
Runs in **Android System WebView (Chromium)**, the web engine that is built into every Android phone and updated
through the Play Store. Works on **Android 8 / 9 and up**. OPFS (including the synchronous access handles SQLite WASM
needs) works from Chromium 102, which every Play-Store-updated phone has; the app shows a message if the phone's WebView
is older than that.

## Build
Upload this folder to a GitHub repo (keep the `.github` folder). The build starts
automatically on push, or go to **Actions → Build Android APK → Run workflow**.
Each successful build is published as a **GitHub Release** (repo page → **Releases** on the right).
Download the APK from there; it does not use up Actions artifact storage.
Keep the repo **private**: the signing key is included so every build installs as an
update over the last one.

## Change the server URL
`app/src/main/java/com/askly/android/AppConfig.java` → `BASE_URL`
(the manifest is fetched from `BASE_URL + /native/app/os/src/native-requirements.json`, same as iOS).

## JavaScript available to your web app

Same as iOS (unchanged calls):

```js
updateNativeApp();

triggerHapticPattern([
  { type: "impact", style: "medium", intensity: 1.0, delay: 0 },
  { type: "notification", style: "success", delay: 120 },
]);
```

Android only – status bar + navigation bar colours:

```js
// both bars the same colour
setSystemBars("#101010");

// status bar, navigation bar
setSystemBars("#101010", "#000000");

// full options (icon colours are chosen automatically unless you set them)
setSystemBars({
  statusBar: "#101010",
  navigationBar: "#000000",
  statusIcons: "light",      // optional: "light" or "dark"
  navigationIcons: "light",  // optional: "light" or "dark"
});

// safe to call from shared code on iOS too:
if (typeof setSystemBars === "function") setSystemBars("#101010");
```
Colours accept `#RGB`, `#RRGGBB`, `#RRGGBBAA`, `rgb()` and `rgba()`. The last colours are
remembered and applied instantly on the next launch.

The app sits **between** the bars (not underneath them); the bars are painted with the
colours you set.

## Browser features switched on
- Camera / microphone (`getUserMedia`) and geolocation (Android runtime permissions are requested on demand; only the
  app's own origin may use them).
- Cookies accepted from your server (the app runs on `127.0.0.1`, so they are "third party").
- `window.open` / `target="_blank"` and links to other sites open in the phone's browser, `mailto:` / `tel:` links too.
- Downloads (`<a download>`, blob exports) are saved to the Downloads folder.
- Fullscreen video / Fullscreen API, `alert` / `confirm` / `prompt`, file pickers.
- Local server supports HTTP Range requests (audio/video seeking) and sends `COEP: credentialless`, so cross-origin
  images/scripts load while `crossOriginIsolated` (SharedArrayBuffer) still works.
- Not available in WebView: the page-level **Web Notifications API** (`new Notification(...)`). Push messages still
  work through Firebase (below). Instead the app exposes `window.AsklyNotifications` (`isEnabled()`, `request()` → Promise<boolean>, `openSettings()`); the web app shows its own "Enable Notifications?" modal after login and calls `request()`, which shows the Android 13+ system prompt (or opens the app's notification settings if it was denied for good). The app no longer asks at launch.
- In debuggable builds, remote debugging works through `chrome://inspect` on desktop Chrome.

## Push notifications (Firebase)
`app/google-services.json` links the app to your Firebase project. The app gets a device token,
the web app reads it from `/__native/push-token` and saves it as `fcm:<token>`, and the notify
worker sends to it through FCM. Notifications are hidden while the app is open.


## Bundled base version + background updates
The whole web app ships inside the APK (`app/src/main/assets/web/`, same paths as on the server).
- **Launch:** the app opens at once from the bundled files (plus any updates downloaded earlier). No loading
  screen, works offline.
- **Background:** it fetches `native-requirements.json` from the server, then checks every file in it. A file is
  only replaced when the server's copy differs (ETag / Last-Modified, then a content hash). Updated files are
  used the next time the app opens.
- **New APK:** the first launch after installing a new APK drops older downloaded updates, so the files shipped
  in that APK open first; the background check then layers the server's changes back on top.
- **`updateNativeApp()`:** drops all downloaded updates, re-checks everything and reloads.
- To refresh the base version, replace the files in `assets/web/` (keep the paths identical to the server's).
- The server must serve the same `kbengine.js` you bundle, otherwise the background check replaces it with the
  server's copy.


## Releases and forced updates
- The version lives in ONE place: `app/src/main/assets/web/native/app/os/srcc/version.json` -> `"version"`.
- On every push the workflow reads it, builds the APK and publishes release `v<version>`
  (same version pushed again = that release is replaced). Android's own `versionCode` is the run number.
- On launch (and when returning to the app, at most every 30 min) the app asks GitHub for the latest release.
  If its version is higher than the bundled `version.json`, the web view is destroyed and a full-screen
  "Askly is out of date" page with an Update button is shown. If GitHub can't be reached the app just runs.
- To force everyone to update: bump `"version"` and push.
- Phones whose WebView is too old (Chromium < 102) get a help page: Huawei WebView on Uptodown for Huawei,
  a system-update note for Amazon Fire, Google Play + Uptodown for everyone else.
