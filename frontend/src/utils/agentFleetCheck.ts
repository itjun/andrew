/** 限制并发；关闭窗口后不再启动队列中的检查。 */
export async function checkAgentFleet<T>(
  hosts: string[],
  check: (host: string) => Promise<T>,
  onResult: (host: string, result: { report: T } | { error: unknown }) => void,
  isCancelled: () => boolean,
  inFlight = new Set<Promise<void>>(),
) {
  const limit = 5;
  let next = 0;
  async function run(host: string) {
    let report: T;
    try {
      report = await check(host);
    } catch (error) {
      if (!isCancelled()) onResult(host, { error });
      return;
    }
    if (!isCancelled()) onResult(host, { report });
  }
  async function worker() {
    while (!isCancelled() && next < hosts.length) {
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
  await Promise.all(Array.from({ length: Math.min(limit, hosts.length) }, () => worker()));
}
