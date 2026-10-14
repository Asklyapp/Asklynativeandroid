#!/usr/bin/env python3
"""
Patches a checkout of Igalia/wpe-android (commit pinned in the workflow) so the library runs on
Android 9 (API 28) instead of Android 12 (API 31):

  * adds RendererFallback (plain EGL/GLES, no ASurfaceControl which needs Android 10+)
  * uses it instead of RendererSurfaceControl
  * lowers the library minSdk to 28
  * turns on WebKit's File System / OPFS feature flags (when they exist in that WebKit build)
  * drops clang-tidy / -Werror (the code is not touched by Igalia's CI any more)
  * only builds the :wpe module

Usage: apply.py <path-to-wpe-android-checkout>
"""
import shutil
import sys
from pathlib import Path

root = Path(sys.argv[1]).resolve()
here = Path(__file__).resolve().parent
browser = root / "wpe/src/main/cpp/Browser"


def replace_once(path, old, new):
    text = path.read_text()
    if text.count(old) != 1:
        sys.exit(f"apply.py: expected exactly one match in {path} for:\n{old}\n(found {text.count(old)})")
    path.write_text(text.replace(old, new))


# 1. renderer sources
for name in ("RendererFallback.h", "RendererFallback.cpp"):
    shutil.copy(here / name, browser / name)

# 2. Page.cpp: use the fallback renderer + enable file-system features
page = browser / "Page.cpp"
replace_once(page, '#include "RendererSurfaceControl.h"', '#include "RendererFallback.h"')
replace_once(page, "#include <unistd.h>\n", "#include <strings.h>\n#include <unistd.h>\n")
replace_once(
    page,
    "std::make_shared<RendererSurfaceControl>(m_viewBackend, uWidth, uHeight)",
    "std::make_shared<RendererFallback>(m_viewBackend, uWidth, uHeight)",
)
replace_once(
    page,
    "} // namespace\n",
    """// Askly: switch on the WebKit feature flags that make up OPFS (File System Access, Storage API, AccessHandle).
void enableFileSystemFeatures(WebKitWebView* webView)
{
    WebKitSettings* settings = webkit_web_view_get_settings(webView);
    WebKitFeatureList* features = webkit_settings_get_all_features();
    gsize count = webkit_feature_list_get_length(features);
    int matched = 0;
    for (gsize i = 0; i < count; ++i) {
        WebKitFeature* feature = webkit_feature_list_get(features, i);
        const char* identifier = webkit_feature_get_identifier(feature);
        if (identifier == nullptr)
            continue;
        // OPFS needs ALL of these (every one is off by default outside Apple platforms in 2.42):
        //   FileSystemAccess -> navigator.storage.getDirectory() and the file/directory handles
        //   StorageAPI       -> navigator.storage itself (StorageManager); without it OPFS does not exist
        //   AccessHandle     -> createSyncAccessHandle() (what SQLite-wasm and most OPFS apps use)
        if (strcasestr(identifier, "FileSystemAccess") == nullptr && strcasestr(identifier, "StorageAPI") == nullptr
            && strcasestr(identifier, "AccessHandle") == nullptr)
            continue;
        ++matched;
        Logging::logDebug("Askly: feature %s was %s, enabling", identifier,
            webkit_settings_get_feature_enabled(settings, feature) ? "on" : "off");
        webkit_settings_set_feature_enabled(settings, feature, TRUE);
    }
    if (matched == 0)
        Logging::logDebug("Askly: no FileSystem feature flags in this WebKit (%u features listed)", (unsigned)count);
    webkit_feature_list_unref(features);
}

} // namespace
""",
)
replace_once(
    page,
    "    webkit_web_view_set_input_method_context(m_webView, m_inputMethodContext.webKitInputMethodContext());\n",
    "    webkit_web_view_set_input_method_context(m_webView, m_inputMethodContext.webKitInputMethodContext());\n"
    "    enableFileSystemFeatures(m_webView);\n",
)

# 3. CMake: no SurfaceControl sources, no clang-tidy / -Werror
cmake = root / "wpe/src/main/cpp/CMakeLists.txt"
replace_once(
    cmake,
    "    Browser/RendererSurfaceControl.cpp\n    Browser/SurfaceControl.cpp)",
    "    Browser/RendererFallback.cpp)",
)
replace_once(cmake, 'option(USE_CODE_TIDY "Use code static analysis on build" ON)',
             'option(USE_CODE_TIDY "Use code static analysis on build" OFF)')
replace_once(cmake, 'option(USE_CODE_WARNINGS_AS_ERRORS "Use code warnings as errors" ON)',
             'option(USE_CODE_WARNINGS_AS_ERRORS "Use code warnings as errors" OFF)')

# 3b. statx() compatibility: build the shim INTO the wrapper's own common library, which every
#     entry library (browser process and the WebKit service processes) depends on. The prebuilt
#     libWPEWebKit then finds statx() there on Android < 11. (The workflow also patchelf's the shim
#     into the prebuilt libraries as a second route.)
shutil.copy(here / "statx_compat.c", root / "wpe/src/main/cpp/Common/statx_compat.c")
replace_once(cmake, "Common/JNI/JNIEnv.cpp Common/JNI/JNIString.cpp)",
             "Common/JNI/JNIEnv.cpp Common/JNI/JNIString.cpp\n                                    Common/statx_compat.c)")

# 4. library minSdk
replace_once(root / "wpe/build.gradle", "minSdk 31", "minSdk 28")

# 5. only the library module
replace_once(root / "settings.gradle", "include ':tools:minibrowser'\ninclude ':tools:mediaplayer'\n", "")

print("apply.py: wpe-android patched for Android 9+")
