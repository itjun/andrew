import { queryOptions } from "@tanstack/react-query";

// 绘图模块随应用一起发布，多个图表和监控页预加载共用一次请求。
export const chartEngineQuery = queryOptions({
  queryKey: ["chart-engine"],
  queryFn: () => import("./chart-modules"),
  networkMode: "always",
  staleTime: Infinity,
  gcTime: Infinity,
  retry: false,
});
