//! macOS detached process creation with no inherited descriptors, the credentials the relay
//! endpoint compares, and the process facts an ancestor walk reads via libproc.

use std::ffi::{c_int, c_void, OsStr};
use std::io;
use std::os::fd::AsRawFd;
use std::os::unix::ffi::OsStrExt;
use std::os::unix::net::UnixStream;
use std::os::unix::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::thread;

use super::ancestry::ProcessFacts;

/// The first descriptor the child must not inherit. Descriptors 0 to 2 are the child's null
/// standard streams.
const FIRST_UNINHERITED: u32 = 3;

/// `getrlimit` resource on Darwin: the number of open files (`RLIMIT_NOFILE`).
const RLIMIT_NOFILE: c_int = 8;

/// `fcntl` command: set the descriptor flags (`F_SETFD`).
const F_SETFD: c_int = 2;

/// `fcntl` descriptor flag: close the descriptor when the process executes another program.
const FD_CLOEXEC: c_int = 1;

/// The descriptor ceiling used when the limit cannot be read.
const FALLBACK_DESCRIPTOR_LIMIT: u32 = 1024;

/// The most descriptors the per-descriptor sweep checks, however high the limit is set.
const MAX_SWEEP: u32 = 1 << 20;

/// Socket option level on Darwin: the local Unix domain socket layer (`SOL_LOCAL`).
const SOL_LOCAL: c_int = 0;

/// Socket option on Darwin: the process id of the peer of a connected Unix socket (`LOCAL_PEERPID`).
const LOCAL_PEERPID: c_int = 0x002;

/// `proc_pidinfo` flavor: basic BSD process information (`PROC_PIDTBSDINFO`).
const PROC_PIDTBSDINFO: c_int = 3;

/// Size of the path buffer passed to `proc_pidpath` (`PROC_PIDPATHINFO_MAXSIZE`).
const PROC_PIDPATHINFO_MAXSIZE: u32 = 4096;

/// The Darwin C `struct rlimit`.
#[repr(C)]
struct RLimit {
    current: u64,
    maximum: u64,
}

/// The Darwin XNU `struct proc_bsdinfo` (136 bytes on 64-bit Darwin).
#[repr(C)]
struct ProcBsdInfo {
    pbi_flags: u32,
    pbi_status: u32,
    pbi_xstatus: u32,
    pbi_pid: u32,
    pbi_ppid: u32,
    pbi_uid: u32,
    pbi_gid: u32,
    pbi_ruid: u32,
    pbi_rgid: u32,
    pbi_svuid: u32,
    pbi_svgid: u32,
    rfu_1: u32,
    pbi_comm: [u8; 16],
    pbi_name: [u8; 32],
    pbi_nfiles: u32,
    pbi_pgjobc: u32,
    pbi_e_tdev: u32,
    pbi_e_tpgid: u32,
    pbi_nice: i32,
    pbi_start_tvsec: u64,
    pbi_start_tvusec: u64,
}

const _: () = assert!(
    size_of::<ProcBsdInfo>() == 136,
    "Darwin struct proc_bsdinfo is 136 bytes on 64-bit targets"
);

extern "C" {
    fn fcntl(descriptor: c_int, command: c_int, ...) -> c_int;
    fn getrlimit(resource: c_int, limit: *mut RLimit) -> c_int;
    fn getuid() -> u32;
    fn getpeereid(s: c_int, euid: *mut u32, egid: *mut u32) -> c_int;
    fn getsockopt(
        socket: c_int,
        level: c_int,
        option: c_int,
        value: *mut c_void,
        length: *mut u32,
    ) -> c_int;
    fn proc_pidinfo(
        pid: c_int,
        flavor: c_int,
        arg: u64,
        buffer: *mut c_void,
        buffersize: c_int,
    ) -> c_int;
    fn proc_pidpath(pid: c_int, buffer: *mut c_void, buffersize: u32) -> c_int;
}

/// The user id this process runs as.
#[must_use]
pub fn current_uid() -> u32 {
    // SAFETY: getuid takes no arguments, cannot fail and touches no memory.
    unsafe { getuid() }
}

/// Who is on the other end of a connected Unix socket, as the kernel recorded it when the
/// connection was made.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct PeerCredentials {
    /// The peer's user id.
    pub user_id: u32,
    /// The peer's process id, or none when the kernel reports none.
    pub process_id: Option<u32>,
}

/// The credentials of the process on the other end of the connected Unix socket `stream`.
pub fn peer_credentials(stream: &UnixStream) -> io::Result<PeerCredentials> {
    let mut euid: u32 = 0;
    let mut egid: u32 = 0;
    // SAFETY: the descriptor is open for the borrow; euid and egid point to writable u32 storage
    // for the whole call.
    if unsafe { getpeereid(stream.as_raw_fd(), &mut euid, &mut egid) } != 0 {
        return Err(io::Error::last_os_error());
    }
    let mut pid: i32 = 0;
    let mut length = size_of::<i32>() as u32;
    // SAFETY: the descriptor is open for the borrow; pid and length describe writable storage for
    // the peer process id for the whole call.
    let read = unsafe {
        getsockopt(
            stream.as_raw_fd(),
            SOL_LOCAL,
            LOCAL_PEERPID,
            (&raw mut pid).cast(),
            &mut length,
        )
    };
    let process_id = if read == 0 {
        u32::try_from(pid).ok().filter(|id| *id > 0)
    } else {
        None
    };
    Ok(PeerCredentials {
        user_id: euid,
        process_id,
    })
}

/// A reader of one process's facts for [`super::ancestry`], via `proc_pidinfo` and `proc_pidpath`.
pub(super) fn process_facts_reader() -> impl Fn(u32) -> Option<ProcessFacts> {
    process_facts
}

/// The facts XNU holds about `process_id`, or none when it has exited or cannot be queried.
fn process_facts(process_id: u32) -> Option<ProcessFacts> {
    let pid = c_int::try_from(process_id).ok().filter(|&id| id > 0)?;
    let mut info = ProcBsdInfo {
        pbi_flags: 0,
        pbi_status: 0,
        pbi_xstatus: 0,
        pbi_pid: 0,
        pbi_ppid: 0,
        pbi_uid: 0,
        pbi_gid: 0,
        pbi_ruid: 0,
        pbi_rgid: 0,
        pbi_svuid: 0,
        pbi_svgid: 0,
        rfu_1: 0,
        pbi_comm: [0; 16],
        pbi_name: [0; 32],
        pbi_nfiles: 0,
        pbi_pgjobc: 0,
        pbi_e_tdev: 0,
        pbi_e_tpgid: 0,
        pbi_nice: 0,
        pbi_start_tvsec: 0,
        pbi_start_tvusec: 0,
    };
    let size = size_of::<ProcBsdInfo>() as c_int;
    // SAFETY: info is a writable ProcBsdInfo of `size` bytes for the whole call.
    let written = unsafe { proc_pidinfo(pid, PROC_PIDTBSDINFO, 0, (&raw mut info).cast(), size) };
    if written != size {
        return None;
    }
    let parent = (info.pbi_ppid != 0).then_some(info.pbi_ppid);
    let started = info
        .pbi_start_tvsec
        .saturating_mul(1_000_000)
        .saturating_add(info.pbi_start_tvusec);
    let mut path_buffer = [0_u8; PROC_PIDPATHINFO_MAXSIZE as usize];
    // SAFETY: path_buffer is a writable byte buffer of PROC_PIDPATHINFO_MAXSIZE bytes for the
    // whole call.
    let path_length = unsafe {
        proc_pidpath(
            pid,
            path_buffer.as_mut_ptr().cast(),
            PROC_PIDPATHINFO_MAXSIZE,
        )
    };
    let image = if path_length > 0 {
        usize::try_from(path_length).ok().and_then(|length| {
            let used = length.min(path_buffer.len());
            let bytes = &path_buffer[..used];
            let bytes = bytes.split(|&byte| byte == 0).next().unwrap_or(bytes);
            (!bytes.is_empty()).then(|| PathBuf::from(OsStr::from_bytes(bytes)))
        })
    } else {
        None
    };
    Some(ProcessFacts {
        parent,
        started,
        image,
    })
}

/// Start `executable` with `arguments` in its own process group, with `directory` as its working
/// directory, null standard streams and no other open descriptor, and return its process id.
///
/// Every descriptor from 3 up is made close-on-exec in the child just before it executes the new
/// program, so nothing the starter holds (a pipe, a file, a socket) outlives it in the child. A
/// failure to execute the program is returned, not hidden: the standard library reports it
/// through its own close-on-exec pipe, which the marking leaves open until the exec.
///
/// A thread collects the child's exit status so an early exit does not linger as a zombie.
///
/// It refuses, spawning nothing, while the session is ending (see [`super::session`]).
pub fn spawn_detached(
    executable: &Path,
    arguments: &[&OsStr],
    directory: &Path,
) -> io::Result<u32> {
    super::session::refuse_start()?;
    let limit = descriptor_limit();
    let mut command = Command::new(executable);
    command
        .args(arguments)
        .current_dir(directory)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .process_group(0);
    // SAFETY: the closure runs between fork and exec, so it may only call async-signal-safe
    // functions. `mark_close_on_exec` calls `fcntl` with integers only and allocates nothing.
    unsafe {
        command.pre_exec(move || {
            mark_close_on_exec(limit);
            Ok(())
        });
    }
    let mut child = command.spawn()?;
    let process_id = child.id();
    thread::spawn(move || {
        let _ = child.wait();
    });
    Ok(process_id)
}

/// The soft limit on open files, read before the fork so the child never calls anything that
/// allocates.
fn descriptor_limit() -> u32 {
    let mut limit = RLimit {
        current: 0,
        maximum: 0,
    };
    // SAFETY: limit is a writable struct of the C layout for the whole call.
    let read = unsafe { getrlimit(RLIMIT_NOFILE, &mut limit) } == 0;
    if !read {
        return FALLBACK_DESCRIPTOR_LIMIT;
    }
    u32::try_from(limit.current)
        .unwrap_or(MAX_SWEEP)
        .min(MAX_SWEEP)
}

/// Mark every descriptor from [`FIRST_UNINHERITED`] below `descriptor_limit` close-on-exec.
fn mark_close_on_exec(descriptor_limit: u32) {
    for descriptor in FIRST_UNINHERITED..descriptor_limit {
        // SAFETY: fcntl with F_SETFD takes integers only. A descriptor that is not open is
        // refused with an error that is ignored.
        unsafe { fcntl(descriptor as c_int, F_SETFD, FD_CLOEXEC) };
    }
}
