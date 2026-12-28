type FleetResult<T> = { report: T } | { error: unknown };

/** 同帧只发一次新增结果，结束时立即交付剩余项，取消后停止排队与回填。 */
export async function checkAgentFleet<T>(
  hosts: string[],
  check: (host: string) => Promise<T>,
  onBatch: (results: ReadonlyMap<string, FleetResult<T>>, isFinal: boolean) => void,
  signal: AbortSignal,
  inFlight = new Set<Promise<void>>(),
) {
  const limit = 5;
  let next = 0;
  let pending = new Map<string, FleetResult<T>>();
  let frame: number | undefined;
  function cancelFrame() {
    if (frame !== undefined) cancelAnimationFrame(frame);
    frame = undefined;
  }
  function publish(isFinal: boolean) {
    frame = undefined;
    if (signal.aborted || !pending.size) return;
    const batch = pending;
    pending = new Map();
    onBatch(batch, isFinal);
  }
  async function run(host: string) {
    let result: FleetResult<T>;
    try {
      result = { report: await check(host) };
    } catch (error) {
      result = { error };
    }
    if (signal.aborted) return;
    pending.set(host, result);
    frame ??= requestAnimationFrame(() => publish(false));
  }
  async function worker() {
    while (!signal.aborted && next < hosts.length) {
      // 已取消的原生调用仍可能占着连接。新一轮也要等它释放名额。
      if (inFlight.size >= limit) {
        await Promise.race(inFlight);
        continue;
      }
      const request = run(hosts[next++]);
      inFlight.add(request);
      try {
        await request;
      } finally {
        inFlight.delete(request);
      }
    }
  }
  signal.addEventListener("abort", cancelFrame);
  try {
    await Promise.all(Array.from({ length: Math.min(limit, hosts.length) }, () => worker()));
  } finally {
    signal.removeEventListener("abort", cancelFrame);
    cancelFrame();
  }
  publish(true);
}
