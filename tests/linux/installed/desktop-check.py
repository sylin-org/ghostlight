"""The Ghostlight window on the real installation, as KDE Plasma (Wayland) sees it.

Drives the installed `ghostlight` and reads the compositor's own list of windows through KWin
scripting, so it counts the windows a person would see. It checks: Open shows one active window;
Open after minimize brings one back; closing keeps the service and Open builds the window again;
eight concurrent Opens give one window; and a service lost with the window closed comes back
without opening it. It needs KDE KWin, `qdbus6`, a user journal or KWin session log and a running installation.
It closes and reopens the real window and stops the real service once (it comes back).

Run: python3 tests/linux/installed/desktop-check.py
"""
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

act("w.closeWindow();")
until(closed, "close before recovery", stable=1)
[lost] = processes(SERVICE)
require_idle()
assert processes(SERVICE) == [lost]
os.kill(lost, 9)
until(lambda: any(pid != lost for pid in processes(SERVICE)), "replacement service", timeout=30)
until(recovered, "one recovered service and tray", stable=3)
checks.append({"phase": "a-lost-service-comes-back-without-opening-the-window"})

report = {"passed": True, "desktop": "KDE Plasma, Wayland", "bin": str(BIN), "checks": checks}
(WORK / "desktop.json").write_text(json.dumps(report, indent=2) + "\n")
print(json.dumps({"passed": True, "phases": [check["phase"] for check in checks]}))
