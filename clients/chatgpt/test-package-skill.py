import json
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest
from zipfile import ZipFile


PACKAGE = Path(__file__).resolve().with_name("package-skill.py")
SKILL_FILES = (
    "skills/design-app/SKILL.md",
    "skills/design-app/references/parts-inventory-update.md",
    "skills/design-app/references/reading-log.md",
)


class PackageSkillTest(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.output = Path(temp.name)

    def package(self, *args, succeeds=True):
        return subprocess.run([sys.executable, str(PACKAGE), *args],
                              cwd=self.output, capture_output=True, text=True, check=succeeds)

    def test_archive_is_portable_and_reproducible(self):
        self.package("archive", "first.zip")
        self.package("archive", "second.zip")
        first = self.output / "first.zip"
        self.assertEqual(first.read_bytes(), (self.output / "second.zip").read_bytes())
        with ZipFile(first) as bundle:
            self.assertCountEqual(bundle.namelist(), ("plugin.json", *SKILL_FILES))
            self.assertEqual(json.loads(bundle.read("plugin.json"))["name"], "agent-app-engine")
            for path in SKILL_FILES:
                self.assertEqual(bundle.read(path), (PACKAGE.parent / path).read_bytes())

    def test_private_package_references_one_registered_app(self):
        self.package("private", "plugin", "--app-id", "plugin_asdk_app_test-connection")
        plugin = self.output / "plugin"
        manifest = json.loads((plugin / "plugin.json").read_bytes())
        self.assertEqual(manifest["extensions"]["com.openai"]["apps"], "./.app.json")
        self.assertEqual(json.loads((plugin / ".app.json").read_bytes()), {
            "apps": {"app-engine": {"id": "asdk_app_test-connection"}},
        })
        for path in SKILL_FILES:
            self.assertEqual((plugin / path).read_bytes(), (PACKAGE.parent / path).read_bytes())

    def test_invalid_app_id_leaves_no_package(self):
        result = self.package("private", "plugin", "--app-id", "https://example.com/mcp", succeeds=False)
        self.assertNotEqual(result.returncode, 0)
        self.assertFalse((self.output / "plugin").exists())


if __name__ == "__main__":
    unittest.main()
