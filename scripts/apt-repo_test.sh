#!/usr/bin/env bash
# 核对安装清单指纹，并用临时密钥签一个最小 APT 源。
# 后半段需要 dpkg-deb、dpkg-scanpackages、apt-ftparchive、gpg。
set -euo pipefail

root=$(cd "$(dirname "$0")/.." && pwd)
cd "$root"
unset GNUPGHOME

# shellcheck disable=SC1091
source website/install-apt.sh

fail() { echo "apt-repo_test: $*" >&2; exit 1; }

apt_supported debian 13 || fail "Debian 13 应支持"
apt_supported debian 12 && fail "Debian 12 不应支持"
apt_supported ubuntu 24.04 || fail "Ubuntu 24.04 应支持"
apt_supported ubuntu 22.04 && fail "Ubuntu 22.04 不应支持"
apt_supported fedora 42 && fail "其他发行版不应支持"
apt_supported debian "" && fail "没有版本号时不应支持"

fpr_home=$(mktemp -d)
chmod 700 "$fpr_home"
fpr=$(GNUPGHOME="$fpr_home" gpg --batch --show-keys --with-colons website/apt/andrew-archive-keyring.gpg | awk -F: '/^fpr:/ {print $10; exit}')
rm -rf "$fpr_home"
[[ -n "$fpr" ]] || fail "公钥没有指纹"
json_fpr=$(python3 -c 'import json; print(json.load(open("website/install.json"))["fingerprint"])')
[[ "$fpr" == "$json_fpr" ]] || fail "install.json 指纹与公钥不一致"
one=$(python3 -c 'import json; print(json.load(open("website/install.json"))["oneLiner"])')
[[ "$one" == "curl -fsSL https://itjun.github.io/andrew/install-apt.sh | sudo bash" ]] || fail "oneLiner 与约定不一致"
grep -q "$one" docs/install.html || fail "安装页没有同一条命令"
grep -q "install.json" docs/install.html || fail "安装页没有清单地址"
grep -q "$one" README.md || fail "README 没有同一条命令"
grep -q "https://itjun.github.io/andrew/install.json" README.md || fail "README 没有清单地址"

if [[ "$(uname -m)" != "x86_64" ]]; then
  set +e
  msg=$(bash website/install-apt.sh 2>&1)
  code=$?
  set -e
  [[ "$code" -ne 0 ]] || fail "非 amd64 上安装脚本应退出"
  [[ "$msg" == *amd64* ]] || fail "非 amd64 时应说明架构：$msg"

  set +e
  msg=$(bash < website/install-apt.sh 2>&1)
  code=$?
  set -e
  [[ "$code" -ne 0 ]] || fail "管道执行安装脚本应退出"
  [[ "$msg" != *"unbound variable"* ]] || fail "管道执行不应因 BASH_SOURCE 退出：$msg"
  [[ "$msg" == *amd64* ]] || fail "管道执行时应说明架构：$msg"
fi

for cmd in dpkg-deb dpkg-scanpackages openssl gpg; do
  if ! command -v "$cmd" >/dev/null; then
    echo "跳过签名源构建：缺少 $cmd"
    exit 0
  fi
done

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
export GNUPGHOME="$work/gnupg"
mkdir -p -m 700 "$GNUPGHOME"
cat > "$work/gen" <<'EOF'
%no-protection
Key-Type: eddsa
Key-Curve: ed25519
Key-Usage: sign
Name-Real: apt-repo-test
Name-Email: test@example.com
Expire-Date: 0
%commit
EOF
gpg --batch --generate-key "$work/gen"
gpg --batch --armor --export-secret-keys > "$work/secret.asc"
gpg --batch --export > "$work/public.gpg"

mkdir -p "$work/pkg/DEBIAN"
cat > "$work/pkg/DEBIAN/control" <<'EOF'
Package: andrew
Version: 0.0.1-1
Architecture: amd64
Maintainer: test <test@example.com>
Description: test package
EOF
dpkg-deb --root-owner-group --build "$work/pkg" "$work/andrew_0.0.1-1_amd64.deb" >/dev/null
mkdir -p "$work/debs"
cp "$work/andrew_0.0.1-1_amd64.deb" "$work/debs/"

bash scripts/apt-repo.sh --debs "$work/debs" --out "$work/repo" --key "$work/secret.asc"

verify_home=$(mktemp -d)
chmod 700 "$verify_home"
GNUPGHOME="$verify_home" gpg --batch --import "$work/public.gpg" >/dev/null
GNUPGHOME="$verify_home" gpg --batch --verify "$work/repo/dists/stable/InRelease" >/dev/null
rm -rf "$verify_home"

grep -q '^Package: andrew$' "$work/repo/dists/stable/main/binary-amd64/Packages" || fail "Packages 缺少包名"
grep -q '^Version: 0.0.1-1$' "$work/repo/dists/stable/main/binary-amd64/Packages" || fail "Packages 缺少版本"
pkg_hash=$(openssl dgst -sha256 "$work/repo/dists/stable/main/binary-amd64/Packages" | awk '{print $NF}')
grep -q "$pkg_hash" "$work/repo/dists/stable/Release" || fail "Release 的 SHA256 与 Packages 不一致"
grep -q 'pool/main/andrew_0.0.1-1_amd64.deb' "$work/repo/dists/stable/main/binary-amd64/Packages" || fail "Packages 缺少文件路径"
[[ -f "$work/repo/dists/stable/Release.gpg" ]] || fail "缺少 Release.gpg"

mkdir -p "$work/old/DEBIAN"
cat > "$work/old/DEBIAN/control" <<'EOF'
Package: Andrew
Version: 0.0.0-1
Architecture: amd64
Maintainer: test <test@example.com>
Description: old name
EOF
dpkg-deb --root-owner-group --build "$work/old" "$work/old.deb" >/dev/null
mkdir -p "$work/olddebs"
cp "$work/old.deb" "$work/olddebs/"
set +e
bash scripts/apt-repo.sh --debs "$work/olddebs" --out "$work/oldrepo" --key "$work/secret.asc"
old_status=$?
set -e
[[ "$old_status" -eq 3 ]] || fail "旧包名应退出 3，得到 $old_status"
[[ ! -d "$work/oldrepo" ]] || fail "没有合格 deb 时不应留下目录"
echo "apt-repo_test: ok"
