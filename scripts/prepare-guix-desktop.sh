#!/bin/sh
# Use the two user-selected, GC-rooted store packages. Never build, fetch,
# patch executables, change profiles or install a system loader.
set -eu
[ "$#" -eq 2 ] || { echo "Usage: $0 WEBKITGTK_FOR_GTK3_ROOT APPINDICATOR_ROOT" >&2; exit 2; }
web=$(readlink -f "$1")
indicator=$(readlink -f "$2")
for root in "$web" "$indicator"; do
    case "$root" in /gnu/store/*) ;; *) echo "Expected a Guix store package" >&2; exit 1;; esac
done
test -f "$web/lib/libwebkit2gtk-4.1.so.0"
test -f "$indicator/lib/libappindicator3.so.1"
case "$(uname -m)" in
    x86_64) loader=ld-linux-x86-64.so.2 ;;
    i686) loader=ld-linux.so.2 ;;
    *) echo "Unsupported desktop architecture" >&2; exit 1 ;;
esac
home=$HOME/.ghostlight
case "$home" in *:*|*';'*|*'$'*) echo "Unsafe loader path" >&2; exit 1;; esac
dest="$home/desktop-runtime"
test ! -e "$dest" && test ! -L "$dest" || { echo "Desktop runtime already exists" >&2; exit 1; }
umask 077
mkdir -p "$home"
stage=$(mktemp -d "$home/.runtime.XXXXXXXX")
trap 'rm -f "$stage"/lib/*; rmdir "$stage/lib" "$stage"' EXIT
mkdir "$stage/lib"
refs=$(guix gc --references "$web" "$indicator")
# Link just the direct dependencies. The store retains their transitive RUNPATHs.
for name in "$loader" libc.so.6 libwebkit2gtk-4.1.so.0 libjavascriptcoregtk-4.1.so.0 \
    libgtk-3.so.0 libgdk-3.so.0 libcairo.so.2 libgdk_pixbuf-2.0.so.0 libsoup-3.0.so.0 \
    libgio-2.0.so.0 libgobject-2.0.so.0 libglib-2.0.so.0 libdbus-1.so.3 libgcc_s.so.1 \
    libappindicator3.so.1 libappindicator3.so; do
    for pkg in "$web" "$indicator" $refs; do
        if [ -f "$pkg/lib/$name" ]; then
            ln -s "$pkg/lib/$name" "$stage/lib/$name"
            break
        fi
    done
    test -f "$stage/lib/$name" || { echo "Missing Guix library $name" >&2; exit 1; }
done
if [ -x "$home/bin/ghostlight-desktop" ]; then
    "$stage/lib/$loader" --library-path "$stage/lib" --list "$home/bin/ghostlight-desktop" >/dev/null
fi
mv -T "$stage" "$dest"
trap - EXIT
echo "Prepared the Ghostlight desktop runtime. Run the release installer to refresh the application entry."
