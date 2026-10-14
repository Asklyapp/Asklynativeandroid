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
#include <pthread.h>
#include <semaphore.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>
#include <time.h>
#include <unistd.h>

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

/* ------------------------------------------------------------------------------------------------
 * Other libc functions that Android only has from API 29/30 and that the prebuilt libraries use.
 * Each one is implemented with older, always-allowed calls (no raw syscalls that the Android 9/10
 * seccomp filter might kill the app for).
 * ---------------------------------------------------------------------------------------------- */
#define ASKLY_EXPORT __attribute__((visibility("default")))
extern int mkostemp(char* path_template, int flags);

/* memfd_create(): an unlinked temporary file in the app's cache dir is the closest portable thing. */
ASKLY_EXPORT
int memfd_create(const char* name, unsigned int flags)
{
    char dir[200];
    char path[256];
    const char* tmp = getenv("TMPDIR");
    int fd;
    (void)name;

    if (tmp != NULL && tmp[0] != '\0') {
        snprintf(dir, sizeof(dir), "%s", tmp);
    } else {
        char cmd[160] = { 0 };
        int cfd = open("/proc/self/cmdline", O_RDONLY | O_CLOEXEC);
        ssize_t n = cfd >= 0 ? read(cfd, cmd, sizeof(cmd) - 1) : -1;
        if (cfd >= 0)
            close(cfd);
        if (n <= 0) {
            errno = ENOSYS;
            return -1;
        }
        char* colon = strchr(cmd, ':'); /* "com.app:WebProcess" -> "com.app" */
        if (colon != NULL)
            *colon = '\0';
        snprintf(dir, sizeof(dir), "/data/data/%s/cache", cmd);
    }
    snprintf(path, sizeof(path), "%s/.memfd-XXXXXX", dir);
    fd = mkostemp(path, (flags & 1U) ? O_CLOEXEC : 0); /* 1 == MFD_CLOEXEC */
    if (fd < 0)
        return -1;
    unlink(path);
    return fd;
}

ASKLY_EXPORT
void* reallocarray(void* ptr, size_t nmemb, size_t size)
{
    if (size != 0 && nmemb > ((size_t)-1) / size) {
        errno = ENOMEM;
        return NULL;
    }
    return realloc(ptr, nmemb * size);
}

/* An absolute deadline on `clk` -> the same deadline on CLOCK_REALTIME. 0 on success, else errno. */
static int to_realtime(clockid_t clk, const struct timespec* abs, struct timespec* out)
{
    struct timespec nm, nr;
    long long ns;
    if (abs == NULL)
        return EINVAL;
    if (clk == CLOCK_REALTIME) {
        *out = *abs;
        return 0;
    }
    if (clk != CLOCK_MONOTONIC)
        return EINVAL;
    clock_gettime(CLOCK_MONOTONIC, &nm);
    clock_gettime(CLOCK_REALTIME, &nr);
    ns = (long long)(abs->tv_sec - nm.tv_sec) * 1000000000LL + (abs->tv_nsec - nm.tv_nsec);
    if (ns < 0)
        ns = 0;
    out->tv_sec = nr.tv_sec + (time_t)(ns / 1000000000LL);
    out->tv_nsec = nr.tv_nsec + (long)(ns % 1000000000LL);
    if (out->tv_nsec >= 1000000000L) {
        out->tv_sec += 1;
        out->tv_nsec -= 1000000000L;
    }
    return 0;
}

ASKLY_EXPORT
int pthread_cond_clockwait(pthread_cond_t* cond, pthread_mutex_t* mutex, clockid_t clk, const struct timespec* abs)
{
    struct timespec ts;
    int e = to_realtime(clk, abs, &ts);
    return e != 0 ? e : pthread_cond_timedwait(cond, mutex, &ts);
}

ASKLY_EXPORT
int pthread_mutex_clocklock(pthread_mutex_t* mutex, clockid_t clk, const struct timespec* abs)
{
    struct timespec ts;
    int e = to_realtime(clk, abs, &ts);
    return e != 0 ? e : pthread_mutex_timedlock(mutex, &ts);
}

ASKLY_EXPORT
int pthread_rwlock_clockrdlock(pthread_rwlock_t* rw, clockid_t clk, const struct timespec* abs)
{
    struct timespec ts;
    int e = to_realtime(clk, abs, &ts);
    return e != 0 ? e : pthread_rwlock_timedrdlock(rw, &ts);
}

ASKLY_EXPORT
int pthread_rwlock_clockwrlock(pthread_rwlock_t* rw, clockid_t clk, const struct timespec* abs)
{
    struct timespec ts;
    int e = to_realtime(clk, abs, &ts);
    return e != 0 ? e : pthread_rwlock_timedwrlock(rw, &ts);
}

ASKLY_EXPORT
int sem_clockwait(sem_t* sem, clockid_t clk, const struct timespec* abs)
{
    struct timespec ts;
    int e = to_realtime(clk, abs, &ts);
    if (e != 0) {
        errno = e;
        return -1;
    }
    return sem_timedwait(sem, &ts);
}

/* renameat2(): only the plain flags == 0 case (== renameat) is supported. */
ASKLY_EXPORT
int renameat2(int olddirfd, const char* oldpath, int newdirfd, const char* newpath, unsigned int flags)
{
    if (flags != 0) {
        errno = EINVAL;
        return -1;
    }
    return renameat(olddirfd, oldpath, newdirfd, newpath);
}
