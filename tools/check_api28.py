#!/usr/bin/env python3
"""
Checks that the prebuilt WPE WebKit libraries can load on Android 9 (API 28):

  1. every undefined symbol must be defined by another bundled library or by the NDK's API-28 system stubs
     (libc, libm, liblog, libandroid, libEGL, libGLESv2, ...). A symbol that only exists from API 29+ is listed.
  2. looks for OPFS (Origin Private File System) strings in the WebKit library.

Usage: check_api28.py <ndk-root> <dir-with-libs> [<dir-with-libs> ...]
Prints a report; always exits 0 so the build can continue (the report decides what to do next).
"""
import re
import subprocess
import sys
from pathlib import Path

ndk = Path(sys.argv[1])
lib_dirs = [Path(a) for a in sys.argv[2:]]
bin_dir = ndk / "toolchains/llvm/prebuilt/linux-x86_64/bin"
readelf = str(bin_dir / "llvm-readelf")
stub_dir = ndk / "toolchains/llvm/prebuilt/linux-x86_64/sysroot/usr/lib/aarch64-linux-android/28"


def dyn_syms(path):
    out = subprocess.run([readelf, "--dyn-syms", "--wide", str(path)], capture_output=True, text=True).stdout
    defined, undefined = set(), set()
    for line in out.splitlines():
        parts = line.split()
        # Num: Value Size Type Bind Vis Ndx Name
        if len(parts) < 8 or not parts[0].endswith(":"):
            continue
        bind, ndx, name = parts[4], parts[6], parts[7].split("@")[0]
        if ndx == "UND":
            if bind != "WEAK":
                undefined.add(name)
        else:
            defined.add(name)
    return defined, undefined


def needed(path):
    out = subprocess.run([readelf, "-d", str(path)], capture_output=True, text=True).stdout
    return re.findall(r"\(NEEDED\)\s+Shared library: \[(.+?)\]", out)


libs = sorted({p for d in lib_dirs if d.is_dir() for p in d.rglob("*.so")}, key=lambda p: p.name)
print(f"Checking {len(libs)} libraries against Android 9 (API 28)")

bundled_defs = {}
bundled_undef = {}
for lib in libs:
    d, u = dyn_syms(lib)
    bundled_defs[lib.name] = d
    bundled_undef[lib.name] = u

stub_defs = {}
for stub in stub_dir.glob("*.so"):
    stub_defs[stub.name] = dyn_syms(stub)[0]

all_defined = set().union(*bundled_defs.values(), *stub_defs.values())
bundled_names = set(bundled_defs)

problems = 0
for lib in libs:
    missing = sorted(bundled_undef[lib.name] - all_defined)
    if missing:
        problems += 1
        print(f"\n[!] {lib.name}: {len(missing)} symbol(s) not available on API 28:")
        for m in missing[:40]:
            print("      " + m)
        if len(missing) > 40:
            print(f"      ... and {len(missing) - 40} more")
    absent = sorted(n for n in needed(lib) if n not in bundled_names and n not in stub_defs
                    and n not in ("libc.so", "libm.so", "libdl.so", "liblog.so"))
    if absent:
        problems += 1
        print(f"\n[!] {lib.name}: needs libraries that are neither bundled nor in the API-28 NDK: {absent}")

print()
print("RESULT: " + ("all native symbols resolve on API 28." if problems == 0
                    else f"{problems} problem(s) found; this WebKit build may not load on Android 9."))

# --- OPFS strings ---------------------------------------------------------------------------
webkit = next((p for p in libs if p.name.startswith("libWPEWebKit")), None)
if webkit:
    data = webkit.read_bytes()
    needles = [b"getDirectory", b"FileSystemDirectoryHandle", b"FileSystemSyncAccessHandle",
               b"createSyncAccessHandle", b"FileSystemFileHandle"]
    print(f"\nOPFS strings in {webkit.name} ({len(data) // (1024 * 1024)} MiB):")
    for n in needles:
        print(f"  {n.decode():30s} {'present' if n in data else 'MISSING'}")
