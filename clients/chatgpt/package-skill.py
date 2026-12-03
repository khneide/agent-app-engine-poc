#!/usr/bin/env python3
"""Package the design-app skill without copying any local state."""

import argparse
import json
from pathlib import Path
import re
from zipfile import ZipFile, ZipInfo


ROOT = Path(__file__).resolve().parent
SKILL = Path("skills/design-app")


def app_id(value):
    if value.startswith("plugin_"):
        value = value[len("plugin_"):]
    if not re.fullmatch(r"asdk_app_[A-Za-z0-9][A-Za-z0-9_-]*", value):
        raise argparse.ArgumentTypeError("expected the registered ChatGPT MCP app ID")
    return value


def json_bytes(value):
    return (json.dumps(value, indent=2) + "\n").encode("utf-8")


def plugin_files(registered_app):
    paths = [SKILL / "SKILL.md", *sorted(
        path.relative_to(ROOT) for path in (ROOT / SKILL / "references").rglob("*.md")
        if path.is_file()
    )]
    files = {path: (ROOT / path).read_bytes() for path in paths}
    manifest = (ROOT / "plugin.json").read_bytes()
    if registered_app:
        metadata = json.loads(manifest)
        metadata.setdefault("extensions", {}).setdefault("com.openai", {})["apps"] = "./.app.json"
        manifest = json_bytes(metadata)
        files[Path(".app.json")] = json_bytes({"apps": {"app-engine": {"id": registered_app}}})
    return {Path("plugin.json"): manifest, **files}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="format", required=True)
    archive = commands.add_parser("archive", help="create a portable skill ZIP")
    archive.add_argument("output", type=Path)
    private = commands.add_parser("private", help="create a local plugin folder for a registered MCP app")
    private.add_argument("output", type=Path)
    private.add_argument("--app-id", required=True, type=app_id)
    args = parser.parse_args()

    try:
        files = plugin_files(getattr(args, "app_id", None))
        if args.format == "archive":
            with ZipFile(args.output, "x") as bundle:
                for path, data in files.items():
                    # An explicit member date keeps the ZIP independent of checkout timestamps.
                    bundle.writestr(ZipInfo(path.as_posix()), data)
        else:
            args.output.mkdir()
            for path, data in files.items():
                target = args.output / path
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_bytes(data)
    except OSError as error:
        parser.exit(1, f"Could not package the skill. {error}\n")

    print(args.output)


if __name__ == "__main__":
    main()
