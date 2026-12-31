#!/usr/bin/env python3
"""Smoke-test the built game in headless Chrome (desktop + mobile).

Usage:
  python3 tools/check.py                # test the current dist/index.html
  python3 tools/check.py --shots 4,11   # test specific levels
Exit code 0 = no console errors and both viewports rendered.
"""
import argparse, http.server, json, os, re, socketserver, subprocess, sys, threading, time

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = HERE if os.path.isdir(os.path.join(HERE, "dist")) else os.path.dirname(HERE)
DIST = os.path.join(ROOT, "dist")
SHOTS = "/tmp/unity-check"
CHROME = [
    "google-chrome", "--headless=new", "--no-sandbox", "--disable-dev-shm-usage",
    "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--hide-scrollbars",
    "--enable-logging=stderr",
]
IGNORE = ("sigmaRadians", "dbus", "GPU stall", "Fontconfig")


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass


def serve(directory, port):
    handler = lambda *a, **k: Quiet(*a, directory=directory, **k)
    httpd = socketserver.TCPServer(("127.0.0.1", port), handler)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    return httpd


def shoot(port, level, size, name, budget=9000):
    url = f"http://127.0.0.1:{port}/index.html?autostart=1&level={level}&auto=1"
    out = os.path.join(SHOTS, f"{name}.png")
    log = os.path.join(SHOTS, f"{name}.log")
    with open(log, "w") as fh:
        subprocess.run(
            CHROME + ["--window-size=" + size, f"--virtual-time-budget={budget}",
                      f"--screenshot={out}", url],
            stderr=fh, stdout=subprocess.DEVNULL, timeout=120,
        )
    errors = []
    with open(log, errors="ignore") as fh:
        for line in fh:
            if "CONSOLE" not in line and "Uncaught" not in line:
                continue
            if any(s in line for s in IGNORE):
                continue
            errors.append(line.strip()[:240])
    ok = os.path.exists(out) and os.path.getsize(out) > 20000
    return ok, errors, out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--shots", default="1,11")
    ap.add_argument("--port", type=int, default=8823)
    args = ap.parse_args()
    os.makedirs(SHOTS, exist_ok=True)
    httpd = serve(DIST, args.port)
    time.sleep(0.6)
    failures = 0
    try:
        for i, lvl in enumerate([int(x) for x in args.shots.split(",")]):
            for size, tag in (("1280,720", "desktop"), ("390,844", "mobile")):
                name = f"lvl{lvl}-{tag}"
                ok, errs, path = shoot(args.port, lvl, size, name)
                print(f"{'OK  ' if ok and not errs else 'FAIL'} {name:22s} {path}")
                for e in errs[:4]:
                    print("      ", e)
                if not ok or errs:
                    failures += 1
    finally:
        httpd.shutdown()
    print("RESULT:", "pass" if failures == 0 else f"{failures} failing view(s)")
    return 0 if failures == 0 else 1


if __name__ == "__main__":
    sys.exit(main())
