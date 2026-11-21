# Askly – Android wrapper

Android version of the iOS wrapper. Same behaviour: downloads the files listed in
`native-requirements.json` on first launch, then runs the app from the device.
Uses **GeckoView (pinned to Firefox 139, May 2025, see the workflow)** (Firefox's engine, bundled inside the app) so every phone runs
the same engine with OPFS, no matter what WebView the phone has.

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

## Browser features switched on (Firefox-for-Android parity)
- Camera / microphone (`getUserMedia`), geolocation, web notifications, persistent storage
  (Android runtime permissions are requested on demand; only the app's own origin may use them).
- Cookies accepted from your server (the app runs on `127.0.0.1`, so they are "third party").
- `window.open` / `target="_blank"` (external links open in the phone's browser), `mailto:` / `tel:` links.
- Downloads (`<a download>`, blob exports) are saved to the Downloads folder.
- Fullscreen video / Fullscreen API.
- Local server supports HTTP Range requests (audio/video seeking) and sends
  `COEP: credentialless` instead of `require-corp`, so cross-origin images/scripts load
  while `crossOriginIsolated` (SharedArrayBuffer) still works.
- In debuggable builds, remote debugging is on (`about:debugging` in desktop Firefox).

## Push notifications (Firebase)
`app/google-services.json` links the app to your Firebase project. The app gets a device token,
the web app reads it from `/__native/push-token` and saves it as `fcm:<token>`, and the notify
worker sends to it through FCM. Notifications are hidden while the app is open.
