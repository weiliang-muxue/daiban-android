"""Check the signed daily and voice APKs before publishing either one."""
import argparse
from pathlib import Path
import os
import re
import shutil
import tempfile
import subprocess
import sys


def run(tool, *args, cwd=None):
    return subprocess.check_output([str(tool.resolve()), *map(str, args)], cwd=cwd, encoding="utf-8", errors="replace")


def metadata(apk, expected_id, tools):
    signer = next((tools / name for name in ("apksigner", "apksigner.bat") if (tools / name).is_file()))
    aapt = next((tools / name for name in ("aapt", "aapt.exe") if (tools / name).is_file()))
    run(signer, "verify", apk)
    # Windows aapt cannot open every Unicode filename. Pass a local ASCII alias.
    with tempfile.TemporaryDirectory(dir=apk.resolve().parent) as tmp:
        alias = Path(tmp) / "release.apk"
        try:
            os.link(apk, alias)
        except OSError:
            shutil.copyfile(apk, alias)
        badging = run(aapt, "dump", "badging", alias.name, cwd=tmp)
    header = next(line for line in badging.splitlines() if line.startswith("package:"))
    fields = dict(re.findall(r"(\w+)='([^']*)'", header))
    if fields.get("name") != expected_id:
        raise ValueError(f"{apk.name} has unexpected package {fields.get('name')}")
    if "android.permission.INTERNET" in badging:
        raise ValueError(f"{apk.name} declares Internet access")
    return fields["versionName"], int(fields["versionCode"])


def verify_tags(version):
    if not re.fullmatch(r"\d+\.\d+\.\d+", version):
        raise ValueError(f"Invalid release version {version}")
    records = []
    for tag in ("v" + version, "voice-v" + version):
        source = subprocess.check_output(
            ["git", "show", f"refs/tags/{tag}:源码/android/app/build.gradle"], encoding="utf-8"
        )
        name = re.search(r"(?m)^\s*versionName\s+['\"]([^'\"]+)['\"]", source)
        code = re.search(r"(?m)^\s*versionCode\s+(\d+)\s*$", source)
        if not name or not code:
            raise ValueError(f"Missing Android version in {tag}")
        records.append((name.group(1), int(code.group(1))))
    if records[0] != records[1] or records[0][0] != version:
        raise ValueError(f"Tag version mismatch for v{version}: {records}")
    print(f"Verified both release tags at v{version}, versionCode {records[0][1]}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="command", required=True)
    tags = sub.add_parser("tags", help="check the paired Git release tags")
    tags.add_argument("version", help="version without a leading v")
    apks = sub.add_parser("apks", help="check both signed APKs before release")
    apks.add_argument("--build-tools", required=True, type=Path, help="Android SDK build-tools directory")
    apks.add_argument("--version", required=True, help="expected versionName, for example 1.7.6")
    apks.add_argument("daily", type=Path)
    apks.add_argument("voice", type=Path)
    args = parser.parse_args()
    if args.command == "tags":
        verify_tags(args.version)
        return
    daily = metadata(args.daily, "com.tiandy.daiban", args.build_tools)
    voice = metadata(args.voice, "com.tiandy.daiban.voice", args.build_tools)
    if daily != voice or daily[0] != args.version:
        raise ValueError(f"Release mismatch. Expected {args.version}. Daily {daily}, voice {voice}.")
    print(f"Verified signed offline APKs at v{daily[0]}, versionCode {daily[1]}")


if __name__ == "__main__":
    try:
        main()
    except (ValueError, OSError, subprocess.CalledProcessError, StopIteration) as exc:
        sys.exit(f"APK verification failed: {exc}")
