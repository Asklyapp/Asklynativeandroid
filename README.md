# Askly – Android wrapper

Android version of the iOS wrapper. Same behaviour: downloads the files listed in
`native-requirements.json` on first launch, then runs the app from the device.
Uses **WPE WebKit** (Igalia's WebKit port for Android, bundled inside the app) so every
phone runs the same engine, no matter what WebView the phone has. Requires Android 12+.

The workflow checks out `Igalia/wpe-android` at a pinned commit, downloads their prebuilt
WebKit binaries, builds `wpeview.aar`, then builds this app against it. Nothing heavy is
compiled on the runner.

## Build
Upload this folder to a GitHub repo (keep the `.github` folder). The build starts
automatically on push, or go to **Actions → Build Android APK → Run workflow**.
Download the APK from the finished run (**Artifacts → AsklyAndroid-WPE-apk**).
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

## Notes on the WPE engine
- No extension API: the three JS functions above are injected by the local server
  (`app/src/main/assets/bridge.js`) and talk to the app through `window.prompt`.
- No file-chooser callback in WPE yet: `<input type="file">` is handled by `bridge.js`
  + the Android picker, and the chosen files are served back to the page as real `File` objects.
- No crash/kill callbacks, so the page is not auto-reloaded if the web process dies.
- To check OPFS, run in the page: `typeof navigator.storage.getDirectory` (should be `"function"`).
