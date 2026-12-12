#!/usr/bin/env python3
import json
from pathlib import Path
import sys

base = json.loads(Path(sys.argv[1]).read_text())
current = json.loads(Path(__file__).with_name("known-failures.json").read_text())
for suite in ("go", "typescript", "vitest"):
    added = set(current[suite]) - set(base[suite])
    if added:
        sys.exit(f"New {suite} failure exemptions are forbidden:\n" + "\n".join(sorted(added)))
for name, patterns in base.get("go_required_output", {}).items():
    if name in current["go"] and not set(patterns) <= set(current.get("go_required_output", {}).get(name, [])):
        sys.exit(f"Do not relax diagnostics for an existing Go failure exemption: {name}")
