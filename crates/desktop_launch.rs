//! Desktop launch shared by the service and the updating shell. Keep the
//! dynamic runtime local to the window, without changing the relay protocol,
//! the release image, the global loader or any inherited environment.

use std::ffi::OsStr;
use std::io;
use std::path::{Path, PathBuf};

/// The static service and edge run without a conventional glibc interpreter.
/// For the GTK shell only, accept an explicitly provisioned private profile
/// when the OS has no conventional interpreter.
pub(crate) fn command(shell: &Path) -> Vec<PathBuf> {
    #[cfg(target_os = "linux")]
    {
        #[cfg(target_arch = "x86_64")]
        let interpreter = Path::new("/lib64/ld-linux-x86-64.so.2");
        #[cfg(target_arch = "x86")]
        let interpreter = Path::new("/lib/ld-linux.so.2");
        #[cfg(any(target_arch = "x86", target_arch = "x86_64"))]
        if let (false, Some(home), Some(name)) = (
            interpreter.exists(),
            shell.parent().and_then(Path::parent),
            interpreter.file_name(),
        ) {
            let lib = home.join("desktop-runtime/lib");
            let loader = lib.join(name);
            if lib.is_absolute()
                && !lib.to_string_lossy().contains([':', ';', '$'])
                && loader.is_file()
            {
                return with_loader(shell, &loader, &lib);
            }
        }
    }
    vec![shell.to_owned()]
}

#[cfg(all(target_os = "linux", any(target_arch = "x86", target_arch = "x86_64")))]
pub(crate) fn with_loader(shell: &Path, loader: &Path, lib: &Path) -> Vec<PathBuf> {
    vec![
        loader.to_owned(),
        "--library-path".into(),
        lib.to_owned(),
        shell.to_owned(),
    ]
}

pub(crate) fn start(shell: &Path, flags: &[&OsStr], home: &Path) -> io::Result<u32> {
    let command = command(shell);
    let mut arguments: Vec<_> = command[1..].iter().map(|part| part.as_os_str()).collect();
    arguments.extend_from_slice(flags);
    ghostlight_relay::os::spawn_detached(&command[0], &arguments, home)
}
