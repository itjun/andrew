import importlib.util
import pathlib
import random
import unittest

SCRIPT = pathlib.Path(__file__).with_name("macos-bundle-version.py")
SPEC = importlib.util.spec_from_file_location("macos_bundle_version", SCRIPT)
MOD = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(MOD)


class MacOSBundleVersionPropTests(unittest.TestCase):
    """Property tests for commit 52b33f2 (macOS bundle version follows release tag)."""

    def test_prop_semver_and_git_describe_extraction(self):
        rng = random.Random(52332)
        for _ in range(200):
            maj, minor, pat = rng.randint(0, 99), rng.randint(0, 99), rng.randint(0, 99)
            prefix = rng.choice(["", "v"])
            suffix = rng.choice([
                "",
                "-rc.1",
                f"-{rng.randint(1, 50)}-g{rng.randrange(16**7):07x}",
                "+build.42",
            ])
            raw = f"{prefix}{maj}.{minor}.{pat}{suffix}"
            self.assertEqual(MOD.bundle_version(raw), f"{maj}.{minor}.{pat}")

    def test_prop_dev_and_hex_sha_fallback(self):
        rng = random.Random(52333)
        self.assertEqual(MOD.bundle_version("dev"), "0.0.0")
        for _ in range(100):
            length = rng.randint(4, 40)
            sha = "".join(rng.choice("0123456789abcdef") for _ in range(length))
            self.assertEqual(MOD.bundle_version(sha), "0.0.0")

    def test_prop_invalid_tags_raise(self):
        for bad in ["", "   ", "v1.2", "release-2026", "abc", "1.2.3.4", "zzzzzz"]:
            with self.assertRaises(ValueError, msg=f"expected ValueError for {bad!r}"):
                MOD.bundle_version(bad)


if __name__ == "__main__":
    unittest.main()
