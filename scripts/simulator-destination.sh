#!/usr/bin/env bash
# Prints an xcodebuild destination for the newest available iPhone simulator,
# so `make test` works on any Mac (and CI runner) without hard-coding a device.
# Override with: make test DESTINATION='platform=iOS Simulator,name=iPhone 18 Pro'
set -euo pipefail

xcrun simctl list devices available --json | /usr/bin/python3 -c '
import json, re, sys

devices = json.load(sys.stdin)["devices"]
def version(runtime):
    match = re.search(r"iOS-(\d+)-(\d+)", runtime)
    return tuple(map(int, match.groups())) if match else None

phones = [
    (version(runtime), device)
    for runtime, listed in devices.items() if version(runtime)
    for device in listed if device["name"].startswith("iPhone")
]
# A booted phone first (no boot wait, no second simulator in memory), then the
# newest iOS, then a Pro: the size the screens were designed at.
phones.sort(key=lambda pair: (
    pair[1]["state"] != "Booted",
    tuple(-part for part in pair[0]),
    "Pro" not in pair[1]["name"],
    "Max" in pair[1]["name"],
    pair[1]["name"],
))
if phones:
    print("platform=iOS Simulator,id=" + phones[0][1]["udid"])
    sys.exit(0)
sys.exit("No available iPhone simulator. Install one in Xcode > Settings > Components.")
'
