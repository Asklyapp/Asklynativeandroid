#!/usr/bin/env python3
"""
Makes the prebuilt WPE WebKit libraries loadable on old Android in ONE build instead of one error per build.

Android's linker refuses to load a library that has an undefined function it cannot find
("cannot locate symbol ..."), but it accepts undefined WEAK symbols (they resolve to NULL).
So, for every undefined symbol that

  * is not defined by another bundled library (incl. our statx/memfd shim), and
  * is not exported by the NDK's API-28 system libraries (libc, libm, liblog, libEGL, ...),

this script flips the symbol's binding from GLOBAL to WEAK, in place (no size change). On a phone that
does have the function (e.g. Android 10 has some API-29 ones) it is still resolved normally. Only if the
app actually CALLS a function the phone lacks does it crash, which the printed list lets us fix.

Usage: weaken_missing.py <ndk-root> <dir-with-libs> [<dir> ...]
Env:   ASKLY_EXTRA_DEFS=lib1:lib2  extra libraries counted as "available" (used for local testing)
"""
import os
import struct
import subprocess
import sys
from pathlib import Path

ndk = Path(sys.argv[1])
dirs = [Path(a) for a in sys.argv[2:]]
bin_dir = ndk / "toolchains/llvm/prebuilt/linux-x86_64/bin"
readelf = os.environ.get("READELF") or str(bin_dir / "llvm-readelf")
stub_dir = ndk / "toolchains/llvm/prebuilt/linux-x86_64/sysroot/usr/lib/aarch64-linux-android/28"


def dyn_syms(path):
    out = subprocess.run([readelf, "--dyn-syms", "--wide", str(path)], capture_output=True, text=True).stdout
    defined, undefined = set(), set()
    for line in out.splitlines():
        p = line.split()
        if len(p) < 8 or not p[0].endswith(":"):
            continue
        bind, ndx, name = p[4], p[6], p[7].split("@")[0]
        if ndx == "UND":
            if bind != "WEAK":
                undefined.add(name)
        else:
            defined.add(name)
    return defined, undefined


libs = sorted({p for d in dirs if d.is_dir() for p in d.rglob("*.so")}, key=lambda p: p.name)
available = set()
undef = {}
for lib in libs:
    d, u = dyn_syms(lib)
    available |= d
    undef[lib] = u
for stub in stub_dir.glob("*.so"):
    available |= dyn_syms(stub)[0]
for extra in filter(None, os.environ.get("ASKLY_EXTRA_DEFS", "").split(":")):
    available |= dyn_syms(extra)[0]


def weaken(path, names):
    """Set STB_WEAK on the given undefined dynamic symbols. Returns how many were changed."""
    data = bytearray(path.read_bytes())
    if data[:4] != b"\x7fELF" or data[4] != 2:
        return 0  # not ELF64
    e_shoff = struct.unpack_from("<Q", data, 0x28)[0]
    e_shentsize, e_shnum = struct.unpack_from("<HH", data, 0x3A)
    if e_shoff == 0 or e_shnum == 0:
        print(f"    ! {path.name}: no section headers, cannot patch")
        return 0
    sections = [struct.unpack_from("<IIQQQQIIQQ", data, e_shoff + i * e_shentsize) for i in range(e_shnum)]
    changed = 0
    for (_n, sh_type, _f, _a, sh_off, sh_size, sh_link, _i, _al, sh_entsize) in sections:
        if sh_type != 11:  # SHT_DYNSYM
            continue
        str_off, str_size = sections[sh_link][4], sections[sh_link][5]
        for i in range(sh_size // 24):
            o = sh_off + i * 24
            st_name, st_info, _oth, st_shndx = struct.unpack_from("<IBBH", data, o)
            if st_shndx != 0 or st_name == 0 or (st_info >> 4) != 1:  # undefined + GLOBAL only
                continue
            end = data.index(b"\0", str_off + st_name)
            name = data[str_off + st_name:end].decode("ascii", "replace").split("@")[0]
            if name in names:
                data[o + 4] = (2 << 4) | (st_info & 0xF)
                changed += 1
    if changed:
        path.write_bytes(bytes(data))
    return changed


print(f"Checked {len(libs)} libraries; {len(available)} symbols available (bundled + API 28).")
total = 0
for lib in libs:
    missing = undef[lib] - available
    if not missing:
        continue
    n = weaken(lib, missing)
    total += n
    print(f"\n{lib.name}: {len(missing)} symbol(s) missing on API 28 -> made weak ({n} patched)")
    for m in sorted(missing):
        print("    " + m)
print(f"\nDONE: {total} undefined symbol(s) made weak.")
