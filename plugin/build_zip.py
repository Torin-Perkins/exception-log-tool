"""Builds dist/usapt-exception-log.zip, the file teammates upload in the Claude desktop app
(Customize -> Plugins -> Add -> Upload plugin). Leaves out node_modules, run output and any login file."""
import json
import os
import zipfile

HERE = os.path.dirname(os.path.abspath(__file__))
SKIP_DIRS = {"node_modules", "dist", "exception-logs", "__pycache__", ".git"}
SKIP_FILES = {".env", "clubready.env", ".DS_Store", "build_zip.py", "package-lock.json"}

version = json.load(open(os.path.join(HERE, ".claude-plugin", "plugin.json")))["version"]
os.makedirs(os.path.join(HERE, "dist"), exist_ok=True)
out = os.path.join(HERE, "dist", "usapt-exception-log.zip")
with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
    for root, dirs, files in os.walk(HERE):
        dirs[:] = sorted(d for d in dirs if d not in SKIP_DIRS)
        for f in sorted(files):
            if f in SKIP_FILES or f.endswith(".env"):
                continue
            path = os.path.join(root, f)
            z.write(path, os.path.relpath(path, HERE))
print(f"wrote {out} (version {version})")
