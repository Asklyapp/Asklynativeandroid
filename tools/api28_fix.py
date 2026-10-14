#!/usr/bin/env python3
"""
Makes the prebuilt WPE WebKit libraries loadable on Android 9 (API 28), and stops the build early if it can't.

For every library in <jniLibs dir>:
  * undefined symbols are looked up in the other bundled libraries and the NDK's API-28 system stubs;
  * symbols that only libaskly_compat.so (wpe-patch/compat) provides => that library gets the shim added as a
    dependency with patchelf, so the linker finds them when the phone's libc doesn't have them;
  * anything still unresolved => reported and the script exits 1 (so you find out in minutes, not after the
    20-minute build).
Also reports whether OPFS code is present in WebKit.

Usage: api28_fix.py <ndk-root> <jniLibs/arm64-v8a> <libaskly_compat.so>
"""
import re
import subprocess
import sys
from pathlib import Path

ndk = Path(sys.argv[1])
jni_dir = Path(sys.argv[2])
shim = Path(sys.argv[3])
bin_dir = ndk / "toolchains/llvm/prebuilt/linux-x86_64/bin"
readelf = str(bin_dir / "llvm-readelf")
stub_dir = ndk / "toolchains/llvm/prebuilt/linux-x86_64/sysroot/usr/lib/aarch64-linux-android/28"


def dyn_syms(path):
    out = subprocess.run([readelf, "--dyn-syms", "--wide", str(path)], capture_output=True, text=True).stdout
    defined, undefined = set(), set()
    for line in out.splitlines():
        parts = line.split()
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


libs = sorted((p for p in jni_dir.glob("*.so") if p.name != shim.name), key=lambda p: p.name)
print(f"Checking {len(libs)} libraries against Android 9 (API 28)\n")

defs, undefs = {}, {}
for lib in libs:
    defs[lib.name], undefs[lib.name] = dyn_syms(lib)
stub_defs = {s.name: dyn_syms(s)[0] for s in stub_dir.glob("*.so")}
shim_defs = dyn_syms(shim)[0]
print(f"Shim {shim.name} provides: {', '.join(sorted(shim_defs))}\n")

system_defined = set().union(*stub_defs.values())
bundled_defined = set().union(*defs.values())
bundled_names = set(defs)

unresolved_total = 0
to_patch = []
for lib in libs:
    missing = undefs[lib.name] - system_defined - bundled_defined
    from_shim = missing & shim_defs
    still = sorted(missing - shim_defs)
    if from_shim:
        to_patch.append(lib)
        print(f"[shim] {lib.name}: {', '.join(sorted(from_shim))}")
    if still:
        unresolved_total += len(still)
        print(f"\n[!!] {lib.name}: {len(still)} symbol(s) NOT available on API 28 and not covered by the shim:")
        for m in still:
            print("       " + m)
        print()
    absent = sorted(n for n in needed(lib) if n not in bundled_names and n not in stub_defs
                    and n not in ("libc.so", "libm.so", "libdl.so", "liblog.so"))
    if absent:
        unresolved_total += len(absent)
        print(f"\n[!!] {lib.name} needs libraries that are neither bundled nor in the API-28 NDK: {absent}\n")

# --- patch ------------------------------------------------------------------------------------
for lib in to_patch:
    if shim.name in needed(lib):
        continue
    subprocess.run(["patchelf", "--add-needed", shim.name, str(lib)], check=True)
    if shim.name not in needed(lib):
        sys.exit(f"patchelf did not add {shim.name} to {lib.name}")
print(f"\nPatched {len(to_patch)} library(ies) to load {shim.name}.")

# --- OPFS strings -----------------------------------------------------------------------------
webkit = next((p for p in libs if p.name.startswith("libWPEWebKit")), None)
if webkit:
    data = webkit.read_bytes()
    print(f"\nOPFS strings in {webkit.name}:")
    for n in (b"getDirectory", b"FileSystemDirectoryHandle", b"FileSystemSyncAccessHandle",
              b"createSyncAccessHandle", b"FileSystemFileHandle"):
        print(f"  {n.decode():30s} {'present' if n in data else 'MISSING'}")

print()
if unresolved_total:
    print(f"RESULT: FAIL - {unresolved_total} problem(s) above. This WebKit build would not load on Android 9.")
    sys.exit(1)
print("RESULT: OK - every native symbol resolves on Android 9 (with the shim).")
