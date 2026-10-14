/*
 * statx() compatibility shim for Android 9 / 10 (API 28-29).
 *
 * The prebuilt WPE WebKit libraries call statx(), which bionic only exports from Android 11 (API 30).
 * On older phones dlopen() fails with: cannot locate symbol "statx".
 *
 * This library exports statx() implemented with fstat()/fstatat(). It is added as a DT_NEEDED
 * dependency of every prebuilt library that references statx (see the workflow step), so the dynamic
 * linker finds it. On Android 11+ libc's own statx is found first and this one is never used.
 *
 * The real statx syscall is deliberately NOT used: on Android 9/10 the app seccomp filter does not
 * allow it and the process would be killed with SIGSYS.
 *
 * The kernel struct layouts are declared here so no NDK header needs to provide struct statx.
 */
#include <errno.h>
#include <fcntl.h>
#include <stdint.h>
#include <string.h>
#include <sys/stat.h>

#ifndef AT_EMPTY_PATH
#define AT_EMPTY_PATH 0x1000
#endif

struct askly_statx_timestamp {
    int64_t tv_sec;
    uint32_t tv_nsec;
    int32_t reserved;
};

struct askly_statx { /* identical layout to the kernel's struct statx (256 bytes) */
    uint32_t stx_mask;
    uint32_t stx_blksize;
    uint64_t stx_attributes;
    uint32_t stx_nlink;
    uint32_t stx_uid;
    uint32_t stx_gid;
    uint16_t stx_mode;
    uint16_t spare0;
    uint64_t stx_ino;
    uint64_t stx_size;
    uint64_t stx_blocks;
    uint64_t stx_attributes_mask;
    struct askly_statx_timestamp stx_atime;
    struct askly_statx_timestamp stx_btime;
    struct askly_statx_timestamp stx_ctime;
    struct askly_statx_timestamp stx_mtime;
    uint32_t stx_rdev_major;
    uint32_t stx_rdev_minor;
    uint32_t stx_dev_major;
    uint32_t stx_dev_minor;
    uint64_t spare2[14];
};

#define ASKLY_STATX_BASIC_STATS 0x000007ffU /* everything except birth time */

static uint32_t dev_major(uint64_t d) { return (uint32_t)(((d >> 8) & 0xfffU) | ((d >> 32) & ~0xfffU)); }
static uint32_t dev_minor(uint64_t d) { return (uint32_t)((d & 0xffU) | ((d >> 12) & ~0xffU)); }

__attribute__((visibility("default")))
int statx(int dirfd, const char* path, int flags, unsigned int mask, struct askly_statx* out)
{
    struct stat st;
    int rc;
    (void)mask;

    if (out == NULL) {
        errno = EFAULT;
        return -1;
    }

    if ((flags & AT_EMPTY_PATH) && (path == NULL || path[0] == '\0'))
        rc = fstat(dirfd, &st);
    else
        rc = fstatat(dirfd, path, &st, flags & AT_SYMLINK_NOFOLLOW);
    if (rc != 0)
        return -1;

    memset(out, 0, sizeof(*out));
    out->stx_mask = ASKLY_STATX_BASIC_STATS;
    out->stx_blksize = (uint32_t)st.st_blksize;
    out->stx_nlink = (uint32_t)st.st_nlink;
    out->stx_uid = (uint32_t)st.st_uid;
    out->stx_gid = (uint32_t)st.st_gid;
    out->stx_mode = (uint16_t)st.st_mode;
    out->stx_ino = (uint64_t)st.st_ino;
    out->stx_size = (uint64_t)st.st_size;
    out->stx_blocks = (uint64_t)st.st_blocks;
    out->stx_atime.tv_sec = st.st_atim.tv_sec;
    out->stx_atime.tv_nsec = (uint32_t)st.st_atim.tv_nsec;
    out->stx_ctime.tv_sec = st.st_ctim.tv_sec;
    out->stx_ctime.tv_nsec = (uint32_t)st.st_ctim.tv_nsec;
    out->stx_mtime.tv_sec = st.st_mtim.tv_sec;
    out->stx_mtime.tv_nsec = (uint32_t)st.st_mtim.tv_nsec;
    out->stx_rdev_major = dev_major((uint64_t)st.st_rdev);
    out->stx_rdev_minor = dev_minor((uint64_t)st.st_rdev);
    out->stx_dev_major = dev_major((uint64_t)st.st_dev);
    out->stx_dev_minor = dev_minor((uint64_t)st.st_dev);
    return 0;
}
