"""Install and identify the checksum-pinned PocketBase and HTMX assets."""

import argparse
import hashlib
import json
import os
import platform
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path
from zipfile import ZipFile


PINS = json.loads(Path(__file__).with_name("pins.json").read_text(encoding="utf-8"))


def digest(path):
    with path.open("rb") as file:
        sha256 = hashlib.sha256()
        for chunk in iter(lambda: file.read(1024 * 1024), b""):
            sha256.update(chunk)
    return sha256.hexdigest()


def fetch_asset(url, destination, expected, asset_dir):
    if asset_dir:
        shutil.copyfile(asset_dir / destination.name, destination)
    else:
        subprocess.run(
            ["curl", "--fail", "--silent", "--show-error", "--location",
             "--max-time", "120", "--output", str(destination), url],
            check=True,
        )
    if digest(destination) != expected:
        raise ValueError(f"SHA-256 verification failed for {destination.name} ({url})")


def install(package, asset_dir):
    pocketbase = PINS["pocketbase"]
    htmx = PINS["htmx"]
    architecture = {"x86_64": "amd64", "aarch64": "arm64"}.get(platform.machine(), platform.machine())
    target = f"{platform.system().lower()}_{architecture}"
    if target not in pocketbase["archiveSha256"]:
        raise ValueError(f"No pinned PocketBase archive for {target}")

    pocketbase_version = pocketbase["version"]
    htmx_version = htmx["version"]
    archive_name = f"pocketbase_{pocketbase_version}_{target}.zip"
    archive_digest = pocketbase["archiveSha256"][target]
    with tempfile.TemporaryDirectory(prefix=".prepare-", dir=package) as directory:
        staging = Path(directory)
        archive = staging / archive_name
        fetch_asset(
            f"https://github.com/pocketbase/pocketbase/releases/download/v{pocketbase_version}/{archive_name}",
            archive, archive_digest, asset_dir,
        )
        script = staging / "htmx.min.js"
        fetch_asset(
            f"https://raw.githubusercontent.com/bigskysoftware/htmx/v{htmx_version}/dist/htmx.min.js",
            script, htmx["sha256"], asset_dir,
        )
        with ZipFile(archive) as release:
            release.extract("pocketbase", staging)
            release.extract("LICENSE.md", staging)
        binary = staging / "pocketbase"
        binary.chmod(0o755)
        license_file = staging / "LICENSE.md"
        manifest = {
            "target": target,
            "pocketbase": {
                "version": pocketbase_version,
                "archive": archive_name,
                "archiveSha256": archive_digest,
                "binarySha256": digest(binary),
                "licenseSha256": digest(license_file),
            },
            "htmx": htmx,
        }
        manifest_file = staging / "manifest.json"
        manifest_file.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")

        runtime = package / "runtime"
        runtime.mkdir(exist_ok=True)
        public = package / "pb_public"
        public.mkdir(exist_ok=True)
        license_file.replace(runtime / license_file.name)
        script.replace(public / script.name)
        binary.replace(runtime / binary.name)
        manifest_file.replace(runtime / manifest_file.name)
    return manifest


def main():
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument("package", type=Path)
    parser.add_argument("--json", action="store_true")
    args = parser.parse_args()
    offline = os.environ.get("APP_ENGINE_RUNTIME_ASSETS")
    try:
        manifest = install(args.package, Path(offline) if offline else None)
    except (OSError, ValueError, subprocess.CalledProcessError) as error:
        sys.exit(str(error))
    if args.json:
        print(json.dumps(manifest))
    else:
        print(f"Prepared PocketBase {manifest['pocketbase']['version']} and "
              f"HTMX {manifest['htmx']['version']} for {manifest['target']}")


if __name__ == "__main__":
    main()
