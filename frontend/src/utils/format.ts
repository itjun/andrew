/** 把 unknown 错误（string / Error / 带 message 对象）格式化为可展示文本 */
export function formatErr(e: unknown): string {
  if (e == null) return "未知错误";
  if (typeof e === "string") return e;
  if (e instanceof Error) return e.message || String(e);
  const any = e as { message?: string };
  if (any.message) return any.message;
  return String(e);
}

const BYTE_UNITS = ["B", "KB", "MB", "GB", "TB", "PB"] as const;
type ByteUnit = (typeof BYTE_UNITS)[number];

export function formatBytes(bytes: number, decimals = 1): string {
  if (!bytes || bytes <= 0) return "0 B";
  const k = 1024;
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  const idx = Math.min(Math.max(i, 0), BYTE_UNITS.length - 1);
  return `${parseFloat((bytes / Math.pow(k, idx)).toFixed(decimals))} ${BYTE_UNITS[idx]}`;
}

/** 对齐 SquirrelDisk fmt_count_compact：321k、2.73M。 */
export function formatScanCount(n: number): string {
  const count = Number.isFinite(n) ? Math.max(0, Math.round(n)) : 0;
  if (count < 1000) return String(count);
  if (count < 1_000_000) return `${Math.floor(count / 1000)}k`;
  return `${(Math.floor(count / 10_000) / 100).toFixed(2)}M`;
}

/** 磁盘容量：十进制（1000）单位，与 macOS「储存空间」口径一致 */
export function formatBytesSI(bytes: number, decimals = 2): string {
  if (!bytes || bytes <= 0) return "0 B";
  const k = 1000;
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  const idx = Math.min(Math.max(i, 0), BYTE_UNITS.length - 1);
  return `${parseFloat((bytes / Math.pow(k, idx)).toFixed(decimals))} ${BYTE_UNITS[idx]}`;
}

/**
 * 按最大值挑一个统一字节单位，给折线 Y 轴用（整轴同一单位，避免刻度 1,800,000,000 B）。
 * 空数据 / 不足 1 KB 时用 B。
 */
export function pickByteScale(maxBytes: number): { unit: ByteUnit; divisor: number } {
  if (!Number.isFinite(maxBytes) || maxBytes < 1024) {
    return { unit: "B", divisor: 1 };
  }
  const k = 1024;
  let i = Math.floor(Math.log(maxBytes) / Math.log(k));
  if (i < 0) i = 0;
  if (i >= BYTE_UNITS.length) i = BYTE_UNITS.length - 1;
  return { unit: BYTE_UNITS[i], divisor: Math.pow(k, i) };
}

/** Y 轴刻度：把原始字节换成 pickByteScale 的单位，不带后缀（单位在轴名上） */
export function formatScaledBytes(bytes: number, divisor: number, decimals?: number): string {
  if (!Number.isFinite(bytes) || bytes === 0) return "0";
  const n = bytes / (divisor || 1);
  if (!Number.isFinite(n)) return "0";
  const d =
    decimals != null
      ? decimals
      : divisor <= 1
        ? 0
        : Math.abs(n) >= 100
          ? 0
          : 1;
  return parseFloat(n.toFixed(d)).toString();
}

/**
 * 内存装机标识容量：Linux MemTotal 常略小于铭牌（BIOS/设备预留）。
 * 按 1024 进制算 GiB 后，取「不小于实测、且偏差 ≤12%」的最小常见档位（如 31.3 → 32G）。
 */
export function formatMemCapacity(bytes: number): string {
  if (!bytes || bytes <= 0) return "0G";
  const gib = bytes / (1024 * 1024 * 1024);
  const common = [
    1, 2, 4, 8, 12, 16, 24, 32, 48, 64, 96, 128, 192, 256, 384, 512, 768, 1024,
  ];
  for (const c of common) {
    if (c + 1e-9 < gib) continue;
    if ((c - gib) / c <= 0.12) {
      return `${c}G`;
    }
  }
  // 已超过最大档或偏差过大：回退精确值
  return formatBytes(bytes);
}

export function formatDurationLong(seconds: number): string {
  if (!seconds || seconds <= 0) return "—";
  const secPerDay = 86400;
  const secPerYear = 365 * secPerDay;
  const secPerMonth = 30 * secPerDay;

  let remain = Math.floor(seconds);
  const years = Math.floor(remain / secPerYear);
  remain = remain % secPerYear;

  let months = 0;
  if (years > 0) {
    months = Math.floor(remain / secPerMonth);
    remain = remain % secPerMonth;
  }

  const d = Math.floor(remain / secPerDay);
  const h = Math.floor((remain % secPerDay) / 3600);
  const m = Math.floor((remain % 3600) / 60);
  const s = Math.floor(remain % 60);

  const parts: string[] = [];
  if (years > 0) {
    parts.push(`${years}年`);
    parts.push(`${months}月`);
    parts.push(`${d}天`);
  } else if (d > 0) {
    parts.push(`${d}天`);
  }
  if (h > 0 || d > 0 || years > 0) parts.push(`${h}小时`);
  if (m > 0 || h > 0 || d > 0 || years > 0) parts.push(`${m}分钟`);
  parts.push(`${s}秒`);
  return parts.join(" ");
}

export function bytesToKBps(deltaBytes: number, deltaMs: number): number {
  if (deltaMs <= 0 || deltaBytes < 0) return 0;
  return deltaBytes / 1024 / (deltaMs / 1000);
}

export function formatRateKBps(kbps: number): string {
  if (!Number.isFinite(kbps) || kbps <= 0) return "0.00 B/s";
  if (kbps >= 1024) return `${(kbps / 1024).toFixed(2)} MB/s`;
  if (kbps >= 1) return `${kbps.toFixed(2)} KB/s`;
  return `${(kbps * 1024).toFixed(2)} B/s`;
}

/** 只用于展示，复制和写回仍用原文。 */
export function normalizeLineEndings(text: string): string {
  return text.includes("\r") ? text.replace(/\r\n?/g, "\n") : text;
}

/** 保留空行，包括末尾换行后的空行。 */
export function splitTextLines(text: string): string[] {
  return normalizeLineEndings(text ?? "").split("\n");
}

// 曲线每次渲染会格式化大量采样点。统一以毫秒传入，沿用系统本地时间。
export function formatLocalClock(ms: number, isWithSeconds = true): string {
  const d = new Date(ms);
  const hours = String(d.getHours()).padStart(2, "0");
  const minutes = String(d.getMinutes()).padStart(2, "0");
  const base = hours + ":" + minutes;
  return isWithSeconds ? base + ":" + String(d.getSeconds()).padStart(2, "0") : base;
}
