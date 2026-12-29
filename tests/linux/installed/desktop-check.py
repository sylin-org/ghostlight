"""The Ghostlight window on the real installation, as KDE Plasma (Wayland) sees it.

Drives the installed `ghostlight` and reads the compositor's own list of windows through KWin
scripting. Open and restore from minimize must show one active window. Closing it keeps
the service alive. Eight concurrent Opens must leave one window, one WebKit network
process and one renderer. A service lost with the window closed must recover without opening it.
Requires KDE KWin, qdbus6, a user journal or KWin session log and a running installation.
The default run closes and reopens the window and stops the real service once.

Use --window-only with a connected browser to omit the service crash and recovery phase.
Run: python3 tests/linux/installed/desktop-check.py
"""
import argparse
import concurrent.futures
import json
import os
import pathlib
import subprocess
import time
import uuid

BIN = pathlib.Path.home() / ".ghostlight" / "bin"
EDGE = BIN / "ghostlight"
SERVICE = BIN / "ghostlight-service"
SHELL = BIN / "ghostlight-desktop"
APP_ID = "org.sylin.ghostlight"
WORK = pathlib.Path(os.environ.get("GHOSTLIGHT_LINUX_INSTALLED_AREA", ".tmp/linux-installed")).resolve()
SESSION_LOG = os.environ.get("GHOSTLIGHT_KWIN_LOG")


def command(args):
    return subprocess.check_output(args, text=True, timeout=30).strip()


def until(read, description, stable=0, timeout=20):
    deadline = time.monotonic() + timeout
    since = None
    previous = None
    while time.monotonic() < deadline:
        value = read()
        if value:
            if value != previous:
                since = time.monotonic()
            if time.monotonic() - since >= stable:
                return value
        previous = value
        time.sleep(0.1)
    raise AssertionError(f"Timed out waiting for {description}")


def kwin(body):
    """Read only a fresh, tagged reply. A missing reply never means zero windows."""
    tag = "GLD_" + uuid.uuid4().hex[:10]
    path = WORK / f"{tag}.js"
    path.write_text("function out(x){print(%s + JSON.stringify(x));}\n" % json.dumps(tag + " ") + body)
    since = time.strftime("%Y-%m-%d %H:%M:%S", time.localtime(time.time() - 2))
    log = pathlib.Path(SESSION_LOG) if SESSION_LOG else None
    offset = log.stat().st_size if log else None

    def reply():
        if log:
            with log.open("rb") as stream:
                stream.seek(offset)
                lines = stream.read().decode(errors="replace").splitlines(keepends=True)
            lines = [line for line in lines if line.endswith("\n")]
        else:
            result = subprocess.run(["journalctl", "--user", "--since", since, "--grep", tag,
                                     "--no-pager", "-o", "cat"], text=True, stdout=subprocess.PIPE, timeout=5)
            if result.returncode not in (0, 1):
                result.check_returncode()
            lines = result.stdout.splitlines()
        return [json.loads(line.split(tag + " ", 1)[1]) for line in lines if tag + " " in line]

    slot = command(["qdbus6", "org.kde.KWin", "/Scripting", "org.kde.kwin.Scripting.loadScript", str(path), tag])
    try:
        command(["qdbus6", "org.kde.KWin", f"/Scripting/Script{slot}", "org.kde.kwin.Script.run"])
        return until(reply, "KWin script reply", timeout=5)
    finally:
        command(["qdbus6", "org.kde.KWin", "/Scripting", "org.kde.kwin.Scripting.unloadScript", tag])
        path.unlink()


SELECT = f"workspace.windowList().filter(w => w.resourceClass === '{APP_ID}')"


def windows():
    found = kwin(f"out({SELECT}.map(w => ({{pid: w.pid, minimized: w.minimized, "
                 "active: workspace.activeWindow === w, id: String(w.internalId)})));")
    return found[0]


def act(body):
    kwin(f"for (const w of {SELECT}) {{ {body} }} out(true);")


def processes(image):
    found = []
    for entry in pathlib.Path("/proc").iterdir():
        if entry.name.isdigit():
            try:
                if os.readlink(entry / "exe") == str(image):
                    found.append(int(entry.name))
            except OSError:
                pass
    return found


def webkit_children(shell, prefix):
    """Count only this shell's WebKit children, independent of other GTK apps."""
    found = []
    for entry in pathlib.Path("/proc").glob("[0-9]*"):
        try:
            if not (entry / "comm").read_bytes().startswith(prefix):
                continue
            status = (entry / "status").read_bytes().splitlines()
            if any(line.split() == [b"PPid:", str(shell).encode()] for line in status):
                found.append(int(entry.name))
        except (FileNotFoundError, ProcessLookupError, PermissionError):
            continue
    return found


def window_word():
    return json.loads(command([str(EDGE), "status", "--json"])).get("window")


def active():
    shown = windows()
    if (len(shown) == 1 and shown[0]["active"] and not shown[0]["minimized"]
            and processes(SHELL) == [shown[0]["pid"]] and window_word() == "shown"):
        return shown[0]


def opened():
    command([str(EDGE), "open"])
    return until(active, "one active installed window", stable=0.5)


def closed():
    return not windows() and window_word() == "tray"


def require_idle():
    status = json.loads(command([str(EDGE), "status", "--json"]))
    connected = status.get("connections", {})
    if any(connected.get(key) for key in ("browsers", "mcp_clients", "command_line")):
        raise SystemExit("Close connected browsers and clients before this service recovery check.")


def recovered():
    assert not windows(), "a recovered service must not open the window"
    return window_word() == "tray" and len(processes(SHELL)) == len(processes(SERVICE)) == 1


parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--window-only", action="store_true", help="skip service loss and recovery")
window_only = parser.parse_args().window_only
if not window_only:
    require_idle()
WORK.mkdir(parents=True, exist_ok=True)
checks = []
first = opened()
checks.append({"phase": "open-shows-one-active-window", "window": first})

act("w.minimized = true;")
until(lambda: any(w["minimized"] for w in windows()), "minimized workbench")
checks.append({"phase": "open-after-minimize-brings-one-back", "window": opened()})

service = processes(SERVICE)
act("w.closeWindow();")
until(closed, "close to tray")
assert processes(SERVICE) == service
checks.append({"phase": "close-keeps-the-service", "window": opened()})

with concurrent.futures.ThreadPoolExecutor(max_workers=8) as pool:
    list(pool.map(lambda _: command([str(EDGE), "open"]), range(8)))
settled = until(active, "concurrent Opens to settle", stable=3)
samples = []
for _ in range(10):
    shown = active()
    assert shown == settled, "expected the same active installed workbench"
    samples.append(shown)
checks.append({"phase": "eight-concurrent-opens-give-one-window", "samples": samples})
assert first["pid"] == settled["pid"], "the shell restarted during the window checks"
network = webkit_children(settled["pid"], b"WebKitNetwork")
assert len(network) == 1, f"expected one WebKit network process after reopens, found {network}"
checks.append({"phase": "reopens-share-one-webkit-network-process", "network": network})


def single_renderer():
    renderers = webkit_children(settled["pid"], b"WebKitWeb")
    return renderers if len(renderers) == 1 else None


renderer = until(single_renderer, "one WebKit renderer after reopens", stable=1)
checks.append({"phase": "reopens-leave-one-renderer", "renderer": renderer})

act("w.closeWindow();")
until(closed, "final close to tray", stable=1)
until(lambda: not webkit_children(settled["pid"], b"WebKitWeb"), "closed renderer to exit", stable=1)
assert processes(SHELL) == [settled["pid"]], "the shell exited with the renderer"
checks.append({"phase": "close-releases-the-renderer"})
if not window_only:
    [lost] = processes(SERVICE)
    require_idle()
    assert processes(SERVICE) == [lost]
    os.kill(lost, 9)
    until(lambda: any(pid != lost for pid in processes(SERVICE)), "replacement service", timeout=30)
    until(recovered, "one recovered service and tray", stable=3)
    checks.append({"phase": "a-lost-service-comes-back-without-opening-the-window"})

report = {"passed": True, "desktop": "KDE Plasma, Wayland", "bin": str(BIN), "checks": checks}
(WORK / ("desktop-window.json" if window_only else "desktop.json")).write_text(json.dumps(report, indent=2) + "\n")
print(json.dumps({"passed": True, "phases": [check["phase"] for check in checks]}))
