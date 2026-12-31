"""在临时目录验证本机安装签名。需要先运行 python3 build.py。"""

from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

from macos_local_install import install, local_identity


def signature(app, *args):
    return subprocess.check_output(
        ["/usr/bin/codesign", "-d", *args, app], stderr=subprocess.STDOUT, text=True
    )


@unittest.skipUnless(sys.platform == "darwin", "需要 macOS 的代码签名工具")
class LocalInstallTest(unittest.TestCase):
    def test_refuse_linked_target(self):
        with tempfile.TemporaryDirectory() as tmp:
            target = Path(tmp) / "Andrew.app"
            target.symlink_to(Path(tmp) / "another.app")
            with self.assertRaises(ValueError):
                install(Path(tmp) / "source.app", target)
            self.assertTrue(target.is_symlink())

    def test_rebuild_keeps_designated_requirement(self):
        source = Path(__file__).resolve().parents[1] / "bin/Andrew.app"
        if not source.is_dir() or not local_identity():
            self.skipTest("请先运行 python3 build.py 生成本机签名和应用包")
        with tempfile.TemporaryDirectory() as tmp:
            rebuilt = Path(tmp) / "rebuilt.app"
            target = Path(tmp) / "Andrew.app"
            subprocess.run(["/usr/bin/ditto", source, rebuilt], check=True)
            subprocess.run(["/usr/bin/plutil", "-replace", "CFBundleVersion", "-string",
                            "999.42.1", rebuilt / "Contents/Info.plist"], check=True)
            subprocess.run(["/usr/bin/codesign", "-fs", "-", rebuilt], check=True)

            install(source, target)
            requirement = signature(target, "-r-").split("designated => ")[1].strip()
            first_hash = signature(target, "-vvv").split("CDHash=")[1].splitlines()[0]
            install(rebuilt, target)
            self.assertNotIn("CDHash=" + first_hash, signature(target, "-vvv"))
            subprocess.run(["/usr/bin/codesign", "--verify", "--strict", "-R=" + requirement,
                            target], check=True)
            self.assertIn("certificate leaf", requirement)

            # 损坏的新包不能覆盖已安装应用。
            (rebuilt / "Contents/Info.plist").write_bytes(b"")
            with self.assertRaises(subprocess.CalledProcessError):
                install(rebuilt, target)
            subprocess.run(["/usr/bin/codesign", "--verify", "-R=" + requirement, target], check=True)


if __name__ == "__main__":
    unittest.main()
