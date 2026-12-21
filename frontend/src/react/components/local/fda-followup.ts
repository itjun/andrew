export type FdaFollowUpPage = "sunburst" | "storage";

export type PendingFdaFollowUp = {
  page: FdaFollowUpPage;
  autoScan: boolean;
  createdAt: number;
};

// 一次性操作不随应用偏好导出，也不恢复旧版仅打开说明就保存的扫描请求。
const STORAGE_KEY = "andrew.disk-access.pending.v2";
const FOLLOW_UP_TTL_MS = 15 * 60 * 1000;

function isFollowUpPage(value: unknown): value is FdaFollowUpPage {
  return value === "sunburst" || value === "storage";
}

export function savePendingFdaFollowUp(
  page: FdaFollowUpPage,
  autoScan: boolean,
  now = Date.now(),
): boolean {
  try {
    const payload: PendingFdaFollowUp = { page, autoScan, createdAt: now };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
    return true;
  } catch {
    return false;
  }
}

export function clearPendingFdaFollowUp(): void {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    /* ignore storage errors */
  }
}

export function readPendingFdaFollowUp(now = Date.now()): PendingFdaFollowUp | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PendingFdaFollowUp>;
    if (
      !parsed ||
      typeof parsed !== "object" ||
      !isFollowUpPage(parsed.page) ||
      typeof parsed.autoScan !== "boolean" ||
      typeof parsed.createdAt !== "number" ||
      !Number.isFinite(parsed.createdAt)
    ) {
      clearPendingFdaFollowUp();
      return null;
    }
    if (now - parsed.createdAt > FOLLOW_UP_TTL_MS || parsed.createdAt > now + 60_000) {
      clearPendingFdaFollowUp();
      return null;
    }
    return {
      page: parsed.page,
      autoScan: parsed.autoScan,
      createdAt: parsed.createdAt,
    };
  } catch {
    clearPendingFdaFollowUp();
    return null;
  }
}

export function consumePendingFdaFollowUp(
  page: FdaFollowUpPage,
  now = Date.now(),
): PendingFdaFollowUp | null {
  const pending = readPendingFdaFollowUp(now);
  if (!pending || pending.page !== page) return null;
  clearPendingFdaFollowUp();
  return pending;
}
