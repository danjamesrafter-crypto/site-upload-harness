#!/usr/bin/env python3
"""Build app.html from src/. Usage: python3 build.py [--release]
--release refuses uncommitted source, so the footer's commit always points at the code that built it."""
import json, subprocess, sys, datetime, pathlib
R = pathlib.Path(__file__).resolve().parent
def git(*a):
    try: return subprocess.run(["git", *a], cwd=R, capture_output=True, text=True, check=True).stdout.strip()
    except Exception: return ""
commit = git("rev-parse", "--short", "HEAD") or "nogit"
dirty = bool(git("status", "--porcelain", "src", "VERSION", "build.py"))
if "--release" in sys.argv and (dirty or commit == "nogit"):
    sys.exit("Refusing to build a release: commit the source first.")
build = {"version": (R / "VERSION").read_text().strip(), "commit": commit + ("-dirty" if dirty else ""),
         "built": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%d %H:%M")}
src = lambda n: (R / "src" / n).read_text()
html = src("shell.html")
for k, v in {"/*VISION*/": src("vision.css"), "/*APPCSS*/": src("app.css"), "<!--LOGO-->": src("logo.svg"),
             "/*BUILD*/null": json.dumps(build), "/*DEMO*/": src("demo.js"), "/*APP*/": src("app.js")}.items():
    assert k in html, k
    html = html.replace(k, v.replace("</script", "<\\/script"))
(R / "app.html").write_text(html)
if "--demo" in sys.argv:
    (R / "demo.html").write_text(html.replace("window.__BUILD__ =", "window.__FORCE_DEMO__ = true;\nwindow.__BUILD__ =", 1))
print("app.html", build, len(html), "bytes")
