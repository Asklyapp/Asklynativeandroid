/*
 * Askly: stand-ins for libc functions that Android 9 does not have.
 *
 * Igalia's prebuilt WebKit was compiled against newer Android system libraries and references
 * functions that only exist from Android 10/11/12 (statx, memfd_create, pthread_cond_clockwait...).
 * This library is added as a dependency of the WebKit libraries (see tools/api28_fix.py), so the
 * dynamic linker finds these when the phone's own libc lacks them. On newer Android, libc's real
 * versions are used where they exist.
 *
 * Nothing here calls a raw syscall that Android 9's seccomp filter could kill the app for:
 * everything is built from calls that have been in bionic since API 28 or earlier.
 */
#define _GNU_SOURCE
#include <errno.h>
#include <fcntl.h>
#include <linux/stat.h>
#include <pthread.h>
#include <semaphore.h>
#include <stdint.h>
#include <stdio.h>
#include <string.h>
#include <sys/stat.h>
#include <sys/sysmacros.h>
#include <sys/types.h>
#include <time.h>
#include <unistd.h>

#define EXPORT __attribute__((visibility("default")))

#ifndef AT_EMPTY_PATH
#define AT_EMPTY_PATH 0x1000
#endif

/* ---- statx(): emulated with fstat/fstatat -------------------------------------------------- */
EXPORT int statx(int dirfd, const char* path, int flags, unsigned int mask, struct statx* out)
{
    (void)mask;
    struct stat st;
    int rc;
    if ((flags & AT_EMPTY_PATH) && (path == NULL || *path == '\0'))
        rc = fstat(dirfd, &st);
    else
        rc = fstatat(dirfd, path, &st, flags & AT_SYMLINK_NOFOLLOW);
    if (rc != 0)
        return -1;

    memset(out, 0, sizeof(*out));
    out->stx_mask = STATX_BASIC_STATS;
    out->stx_blksize = (uint32_t)st.st_blksize;
    out->stx_nlink = (uint32_t)st.st_nlink;
    out->stx_uid = st.st_uid;
    out->stx_gid = st.st_gid;
    out->stx_mode = (uint16_t)st.st_mode;
    out->stx_ino = st.st_ino;
    out->stx_size = (uint64_t)st.st_size;
    out->stx_blocks = (uint64_t)st.st_blocks;
    out->stx_atime.tv_sec = st.st_atim.tv_sec;
    out->stx_atime.tv_nsec = (uint32_t)st.st_atim.tv_nsec;
    out->stx_mtime.tv_sec = st.st_mtim.tv_sec;
    out->stx_mtime.tv_nsec = (uint32_t)st.st_mtim.tv_nsec;
    out->stx_ctime.tv_sec = st.st_ctim.tv_sec;
    out->stx_ctime.tv_nsec = (uint32_t)st.st_ctim.tv_nsec;
    out->stx_rdev_major = major(st.st_rdev);
    out->stx_rdev_minor = minor(st.st_rdev);
    out->stx_dev_major = major(st.st_dev);
    out->stx_dev_minor = minor(st.st_dev);
    return 0;
}

/* ---- things callers already know how to live without: report "not supported" -------------- */
EXPORT int memfd_create(const char* name, unsigned int flags)
{
    (void)name; (void)flags;
    errno = ENOSYS;
    return -1;
}

EXPORT int renameat2(int olddirfd, const char* oldpath, int newdirfd, const char* newpath, unsigned int flags)
{
    if (flags == 0)
        return renameat(olddirfd, oldpath, newdirfd, newpath);
    errno = ENOSYS;
    return -1;
}

EXPORT ssize_t copy_file_range(int fd_in, off_t* off_in, int fd_out, off_t* off_out, size_t len, unsigned int flags)
{
    (void)fd_in; (void)off_in; (void)fd_out; (void)off_out; (void)len; (void)flags;
    errno = ENOSYS;
    return -1;
}

EXPORT int close_range(unsigned int first, unsigned int last, unsigned int flags)
{
    (void)first; (void)last; (void)flags;
    errno = ENOSYS;
    return -1;
}

EXPORT int pidfd_open(int pid, unsigned int flags)
{
    (void)pid; (void)flags;
    errno = ENOSYS;
    return -1;
}

EXPORT int pidfd_send_signal(int pidfd, int sig, const void* info, unsigned int flags)
{
    (void)pidfd; (void)sig; (void)info; (void)flags;
    errno = ENOSYS;
    return -1;
}

EXPORT int pidfd_getfd(int pidfd, int targetfd, unsigned int flags)
{
    (void)pidfd; (void)targetfd; (void)flags;
    errno = ENOSYS;
    return -1;
}

/* ---- clock-selectable waits (Android 11+) built on the API-28 *_monotonic_np calls --------- */
EXPORT int pthread_cond_clockwait(pthread_cond_t* cond, pthread_mutex_t* mutex, clockid_t clock,
    const struct timespec* abstime)
{
    if (clock == CLOCK_MONOTONIC)
        return pthread_cond_timedwait_monotonic_np(cond, mutex, abstime);
    if (clock == CLOCK_REALTIME)
        return pthread_cond_timedwait(cond, mutex, abstime);
    return EINVAL;
}

EXPORT int pthread_mutex_clocklock(pthread_mutex_t* mutex, clockid_t clock, const struct timespec* abstime)
{
    if (clock == CLOCK_MONOTONIC)
        return pthread_mutex_timedlock_monotonic_np(mutex, abstime);
    if (clock == CLOCK_REALTIME)
        return pthread_mutex_timedlock(mutex, abstime);
    return EINVAL;
}

EXPORT int pthread_rwlock_clockrdlock(pthread_rwlock_t* lock, clockid_t clock, const struct timespec* abstime)
{
    if (clock == CLOCK_MONOTONIC)
        return pthread_rwlock_timedrdlock_monotonic_np(lock, abstime);
    if (clock == CLOCK_REALTIME)
        return pthread_rwlock_timedrdlock(lock, abstime);
    return EINVAL;
}

EXPORT int pthread_rwlock_clockwrlock(pthread_rwlock_t* lock, clockid_t clock, const struct timespec* abstime)
{
    if (clock == CLOCK_MONOTONIC)
        return pthread_rwlock_timedwrlock_monotonic_np(lock, abstime);
    if (clock == CLOCK_REALTIME)
        return pthread_rwlock_timedwrlock(lock, abstime);
    return EINVAL;
}

EXPORT int sem_clockwait(sem_t* sem, clockid_t clock, const struct timespec* abstime)
{
    if (clock == CLOCK_REALTIME)
        return sem_timedwait(sem, abstime);
    if (clock != CLOCK_MONOTONIC) {
        errno = EINVAL;
        return -1;
    }
    /* Convert the monotonic deadline to a realtime one. */
    struct timespec mono, real, deadline;
    clock_gettime(CLOCK_MONOTONIC, &mono);
    clock_gettime(CLOCK_REALTIME, &real);
    deadline.tv_sec = real.tv_sec + (abstime->tv_sec - mono.tv_sec);
    deadline.tv_nsec = real.tv_nsec + (abstime->tv_nsec - mono.tv_nsec);
    while (deadline.tv_nsec < 0) {
        deadline.tv_nsec += 1000000000L;
        deadline.tv_sec -= 1;
    }
    while (deadline.tv_nsec >= 1000000000L) {
        deadline.tv_nsec -= 1000000000L;
        deadline.tv_sec += 1;
    }
    return sem_timedwait(sem, &deadline);
}
