# Askly – Android wrapper

Android version of the iOS wrapper. Same behaviour: downloads the files listed in
`native-requirements.json` on first launch, then runs the app from the device.
Uses **WPE WebKit** (Igalia's WebKit port for Android, bundled inside the app) so every
phone runs the same engine, no matter what WebView the phone has. **Requires Android 9+** (arm64).

### Why WebKit 2.42.1 and not the latest?
Current WPE for Android needs Android 12: its renderer uses `ASurfaceControl` (Android 10+) and
Igalia's prebuilt WebKit has been compiled for API 31 since Nov 2023. 2.42.1 is the newest build
made *before* that switch. `wpe-patch/` adds a plain OpenGL ES renderer (`RendererFallback`) to it,
lowers `minSdk` to 28 and switches on WebKit's File System / OPFS feature flags.

The workflow checks out `Igalia/wpe-android` at a pinned commit (2.42.1 era), patches it with
`wpe-patch/apply.py`, downloads Igalia's prebuilt WebKit 2.42.1 binaries, builds `wpeview.aar`,
then builds this app against it. Nothing heavy is compiled on the runner.

Every run also checks the prebuilt libraries (`tools/check_api28.py`): that all their native symbols
exist on API 28, and that OPFS code is present inside WebKit. Read it in the run's **Summary** page
(or the `android9-check` artifact). **Look at it after the first build.**

### If OPFS is not available
Run in the page: `typeof navigator.storage.getDirectory` (must be `"function"`). Also look in
`adb logcat -s WPEAndroid` for the `Askly: feature ...` lines: they show which FileSystem
feature flags WebKit offered and that they were switched on. If the check report says the OPFS
strings are MISSING, this WebKit version has no OPFS at all and no WPE build for Android 9 will.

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
- No extension API and no `window.prompt` hook in WPE 2.42: the JS functions above are injected by the
  local server (`app/src/main/assets/bridge.js`) and send their messages as requests to the app's own
  local server (`/__bridge`, protected by a random per-launch token).
- No file-chooser callback in WPE: `<input type="file">` is handled by `bridge.js`
  + the Android picker, and the chosen files are served back to the page as real `File` objects
  (the page polls `/__pick_result` because the app cannot call into the page).
- Rendering uses `RendererFallback` (EGL/GLES, one full-screen quad per frame), not Igalia's ASurfaceControl path.
- No crash/kill callbacks, so the page is not auto-reloaded if the web process dies.
- To check OPFS, run in the page: `typeof navigator.storage.getDirectory` (should be `"function"`).

## Android 9/10 and `statx`
The prebuilt WebKit libraries call `statx()`, which Android only provides from 11. The workflow
builds `wpe-patch/statx_compat.c` into `libstatx_compat.so` (fstat-based, no syscall) and adds it
as a dependency of every library that needs it, and also compiles it into the wrapper's own
`libWPEAndroidCommon.so` (loaded by the app and by the WebKit service processes), so the engine loads on
Android 9+. The workflow fails if neither route is in the build.

## Other missing functions (`memfd_create`, ...)
`wpe-patch/statx_compat.c` also provides `memfd_create`, `pthread_cond_clockwait` and a few more Android 11
functions. `tools/weaken_missing.py` then lists every remaining function the prebuilt libraries need that
Android 9 lacks (see the build summary / `weak-symbols.txt`) and marks them optional so loading never fails
on them; only an actual call to one of them would crash.

## OPFS on WebKit 2.42.1
In 2.42 three WebKit settings are needed and all are OFF by default outside Apple platforms:
`StorageAPIEnabled` (creates `navigator.storage`), `FileSystemAccessEnabled` (`getDirectory()` + handles)
and `AccessHandleEnabled` (`createSyncAccessHandle()`, workers only). `wpe-patch/apply.py` switches all three on.
2.42 has no `createWritable()`; write through `createSyncAccessHandle()` inside a Worker.
Check in the page: `typeof navigator.storage?.getDirectory` should be `"function"`.
