#!/usr/bin/env bash
# 用一组 deb 生成签名 APT 源（dists/stable + pool/main）。
# 私钥只在调用时传入，不写入输出目录。
#
#   scripts/apt-repo.sh --debs DIR --out DIR --key PRIVATE_KEY
set -euo pipefail

debs_dir=
out_dir=
key_file=

while [[ $# -gt 0 ]]; do
  case "$1" in
    --debs) debs_dir=$2; shift 2 ;;
    --out) out_dir=$2; shift 2 ;;
    --key) key_file=$2; shift 2 ;;
    *) echo "未知参数：$1" >&2; exit 2 ;;
  esac
done

if [[ -z "$debs_dir" || -z "$out_dir" || -z "$key_file" ]]; then
  echo "用法：scripts/apt-repo.sh --debs DIR --out DIR --key PRIVATE_KEY" >&2
  exit 2
fi
if [[ ! -d "$debs_dir" ]]; then
  echo "deb 目录不存在：$debs_dir" >&2
  exit 1
fi
if [[ ! -f "$key_file" ]]; then
  echo "签名私钥不存在" >&2
  exit 1
fi
for cmd in dpkg-deb dpkg-scanpackages openssl gpg gzip; do
  if ! command -v "$cmd" >/dev/null; then
    echo "缺少命令：$cmd" >&2
    exit 1
  fi
done

# dpkg-deb --field 会把包名改成小写，控制文件里的 Package 仍可能是 Andrew。
control_field() {
  dpkg-deb -I "$1" control | awk -F': ' -v key="$2" '$1 == key {print $2; exit}'
}

shopt -s nullglob
debs=("$debs_dir"/*.deb)
if [[ ${#debs[@]} -eq 0 ]]; then
  echo "目录里没有 deb：$debs_dir" >&2
  exit 1
fi

rm -rf "$out_dir"
mkdir -p "$out_dir/pool/main" "$out_dir/dists/stable/main/binary-amd64"

kept=0
for deb in "${debs[@]}"; do
  pkg=$(control_field "$deb" Package)
  ver=$(control_field "$deb" Version)
  arch=$(control_field "$deb" Architecture)
  if [[ "$pkg" != "andrew" || "$arch" != "amd64" ]]; then
    echo "跳过 $deb（Package: $pkg，Architecture: $arch）" >&2
    continue
  fi
  cp "$deb" "$out_dir/pool/main/andrew_${ver}_amd64.deb"
  kept=$((kept + 1))
done
if [[ "$kept" -eq 0 ]]; then
  rm -rf "$out_dir"
  echo "没有包名为 andrew 的 amd64 deb" >&2
  exit 3
fi

(
  cd "$out_dir"
  dpkg-scanpackages --arch amd64 pool /dev/null > dists/stable/main/binary-amd64/Packages
  gzip -n -9c dists/stable/main/binary-amd64/Packages > dists/stable/main/binary-amd64/Packages.gz
)

# Release 的字段与 apt-ftparchive release 一致，方便没有 apt-utils 的环境生成同一份索引。
release_file="$out_dir/dists/stable/Release"
{
  echo "Origin: Andrew"
  echo "Label: Andrew"
  echo "Suite: stable"
  echo "Codename: stable"
  echo "Architectures: amd64"
  echo "Components: main"
  echo "Description: Andrew desktop packages"
  echo "Date: $(LC_ALL=C date -u +"%a, %d %b %Y %H:%M:%S +0000")"
  for algo in md5 sha1 sha256; do
    case "$algo" in
      md5) echo "MD5Sum:" ;;
      sha1) echo "SHA1:" ;;
      sha256) echo "SHA256:" ;;
    esac
    while IFS= read -r file; do
      sum=$(openssl dgst -"$algo" "$file" | awk '{print $NF}')
      size=$(wc -c < "$file" | tr -d ' ')
      rel=${file#"$out_dir/dists/stable/"}
      printf ' %s %s %s\n' "$sum" "$size" "$rel"
    done < <(find "$out_dir/dists/stable" -type f ! -name Release ! -name Release.gpg ! -name InRelease | sort)
  done
} > "$release_file"

gnupg=$(mktemp -d)
chmod 700 "$gnupg"
cleanup() { rm -rf "$gnupg"; }
trap cleanup EXIT
export GNUPGHOME="$gnupg"
gpg --batch --import "$key_file" >/dev/null
keyid=$(gpg --batch --with-colons --list-secret-keys | awk -F: '/^fpr:/ {print $10; exit}')
if [[ -z "$keyid" ]]; then
  echo "私钥里没有可用于签名的密钥" >&2
  exit 1
fi
gpg --batch --yes --pinentry-mode loopback --local-user "$keyid" \
  --clearsign --output "$out_dir/dists/stable/InRelease" "$out_dir/dists/stable/Release"
gpg --batch --yes --pinentry-mode loopback --local-user "$keyid" \
  --detach-sign --armor --output "$out_dir/dists/stable/Release.gpg" "$out_dir/dists/stable/Release"
chmod -R a+rX "$out_dir"
