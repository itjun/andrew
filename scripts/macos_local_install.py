"""给本机安装的 Andrew 保持固定签名，发布用的 bin/Andrew.app 保持不变。"""

import ctypes
import os
from pathlib import Path
import plistlib
import re
import subprocess
import sys
import tempfile

KEYCHAIN = Path.home() / "Library/Keychains/login.keychain-db"
NAME = "Andrew Local Signing"
IDENTIFIER = 'identifier "com.itjun.andrew"'


def local_identity():
    # 自签证书无需加入系统信任。find-identity 的 -v 会过滤掉这类身份。
    identities = subprocess.check_output(
        ["/usr/bin/security", "find-identity", "-p", "codesigning", KEYCHAIN], text=True
    )
    matches = set(re.findall(r'\b([A-Fa-f0-9]{40}) "' + re.escape(NAME) + '"', identities))
    if len(matches) > 1:
        raise RuntimeError(f"登录钥匙串中存在多份 {NAME}，请先确认保留哪一份")
    return next(iter(matches), None)


def create_identity():
    existing = subprocess.run(["/usr/bin/security", "find-certificate", "-c", NAME, KEYCHAIN],
                              stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, text=True)
    if existing.returncode == 0:
        raise RuntimeError(f"{NAME} 已存在但签名私钥不可用，请检查登录钥匙串")
    if existing.returncode != 44:  # errSecItemNotFound
        existing.check_returncode()
    print(f"==> 在登录钥匙串创建本机签名 {NAME}")
    with tempfile.TemporaryDirectory() as tmp:
        config = Path(tmp) / "cert.cnf"
        config.write_text(f"""[req]
distinguished_name = dn
x509_extensions = ext
prompt = no
[dn]
CN = {NAME}
[ext]
basicConstraints = critical,CA:false
keyUsage = critical,digitalSignature
extendedKeyUsage = critical,codeSigning
""")
        pem = Path(tmp) / "identity.pem"
        pem.touch(mode=0o600)
        cert = subprocess.check_output([
            "/usr/bin/openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes",
            "-days", "3650", "-config", config, "-keyout", pem,
        ])
        with pem.open("ab") as bundle:
            bundle.write(cert)
        subprocess.run(["/usr/bin/security", "import", pem, "-f", "pemseq", "-k", KEYCHAIN,
                        "-x", "-T", "/usr/bin/codesign"], check=True)
    identity = local_identity()
    if not identity:
        raise RuntimeError(f"未找到刚导入的 {NAME} 签名身份")
    return identity


def install(source, target):
    if target.is_symlink():
        raise ValueError(f"安装目标不能是符号链接：{target}")
    if target.exists():
        with (target / "Contents/Info.plist").open("rb") as plist:
            if plistlib.load(plist).get("CFBundleIdentifier") != "com.itjun.andrew":
                raise ValueError(f"安装目标不是 Andrew：{target}")
    with tempfile.TemporaryDirectory(prefix=".andrew-", dir=target.parent) as tmp:
        staged = Path(tmp) / "Andrew.app"
        subprocess.run(["/usr/bin/ditto", source, staged], check=True)
        subprocess.run(["/usr/bin/codesign", "--verify", "--deep", "--strict",
                        "-R=" + IDENTIFIER, staged], check=True)
        identity = local_identity() or create_identity()
        subprocess.run(["/usr/bin/codesign", "--force", "--sign", identity,
                        "--keychain", KEYCHAIN, "--timestamp=none", staged], check=True)
        requirement = f'{IDENTIFIER} and certificate leaf = H"{identity}"'
        subprocess.run(["/usr/bin/codesign", "--verify", "--deep", "--strict",
                        "-R=" + requirement, staged], check=True)
        if not target.exists():
            staged.rename(target)
            return
        # macOS 在同一卷内原子交换两份应用。交换失败时原安装仍在，成功后只清理旧包。
        rename_swap = 0x00000002  # sys/stdio.h 中的 RENAME_SWAP
        rename = ctypes.CDLL(None, use_errno=True).renamex_np
        rename.argtypes = [ctypes.c_char_p, ctypes.c_char_p, ctypes.c_uint]
        if rename(os.fsencode(staged), os.fsencode(target), rename_swap) != 0:
            err = ctypes.get_errno()
            raise OSError(err, os.strerror(err), target)


if __name__ == "__main__":
    install(Path(sys.argv[1]), Path("/Applications/Andrew.app"))
