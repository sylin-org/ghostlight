"""Check real installed Open and reopen against Hyprland's keyboard focus."""
import argparse
from concurrent.futures import ThreadPoolExecutor
import json
from pathlib import Path
import subprocess
import time

BIN = Path.home() / ".ghostlight" / "bin"
EDGE = BIN / "ghostlight"
APP_ID = "org.sylin.ghostlight"


class Blocked(Exception):
    """The compositor cannot currently provide a valid focus observation."""


def query(name):
    try:
        return json.loads(subprocess.check_output(["hyprctl", "-j", name], timeout=5))
    except (OSError, subprocess.SubprocessError, ValueError) as error:
        raise Blocked(f"cannot read hyprctl {name}") from error


def ready():
    # logind can say LockedHint=no while Hyprland refuses keyboard focus.
    if query("locked").get("locked") is not False:
        raise Blocked("Hyprland is locked or its lock state is unknown")
    if not any(m.get("focused") and m.get("dpmsStatus") is True for m in query("monitors")):
        raise Blocked("no awake focused monitor")


def windows():
    return [w for w in query("clients") if w["class"] == APP_ID and w["mapped"]]


def images(name):
    image = BIN / name
    found = []
    for entry in Path("/proc").iterdir():
        if entry.name.isdecimal():
            try:
                if image.samefile(entry / "exe"):
                    found.append(int(entry.name))
            except (FileNotFoundError, PermissionError, ProcessLookupError):
                continue
    return found


def sample(previous):
    ready()
    clients = windows()
    if len(clients) != 1:
        return None, f"{len(clients)} mapped windows"
    window = clients[0]
    identity = window["stableId"]
    if identity in previous:
        return None, "still the old window"
    if window["hidden"] or not window["visible"]:
        return None, "window is hidden"
    if query("activewindow").get("address") != window["address"]:
        return None, "window mapped without keyboard focus"
    if images("ghostlight-desktop") != [window["pid"]] or len(images("ghostlight-service")) != 1:
        return None, "installed processes do not match"
    status = json.loads(subprocess.check_output([EDGE, "status", "--json"], timeout=5))
    if not status.get("running") or status.get("window") != "shown":
        return None, "workbench not shown"
    ready()
    return identity, "focus not stable"


def exercise(count):
    ready()
    previous = {w["stableId"] for w in windows()}
    ready()

    def open_window(_):
        subprocess.run([EDGE, "open"], check=True, timeout=30, stdout=subprocess.DEVNULL)

    with ThreadPoolExecutor(max_workers=count) as pool:
        list(pool.map(open_window, range(count)))
    # Open can replace a GTK window more than once during a burst. Require
    # consecutive focused observations of the same replacement for one second.
    deadline = time.monotonic() + 15
    last = None
    since = time.monotonic()
    while True:
        current, reason = sample(previous)
        now = time.monotonic()
        if now >= deadline:
            ready()
            raise RuntimeError(f"{count} Open request(s): {reason}")
        if current != last:
            last, since = current, now
        elif current is not None and now - since >= 1:
            print(f"PASS: {count} Open request(s), one focused installed window")
            return
        time.sleep(0.1)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--exercise-installed-stack", action="store_true")
    args = parser.parse_args()
    try:
        ready()
        if not args.exercise_installed_stack:
            print("Ready for focus checks. No Open requested.")
            return 0
        for count in (1, 1, 8):
            exercise(count)
    except Blocked as error:
        print(f"BLOCKED: {error}")
        return 2
    except (OSError, ValueError, KeyError, subprocess.SubprocessError, RuntimeError) as error:
        print(f"FAIL: {error}")
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
