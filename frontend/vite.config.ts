import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import wails from "@wailsio/runtime/plugins/vite";
import { fileURLToPath, URL } from "node:url";

export default defineConfig({
  server: {
    host: "127.0.0.1",
    port: Number(process.env.WAILS_VITE_PORT) || 9245,
    strictPort: true,
  },
  // 让 ECharts 动态加载的组件和核心共用同一次预构建，避免旧缓存切换时轴组件注册到另一份实例。
  optimizeDeps: { include: ["echarts/core", "echarts/charts", "echarts/components", "echarts/features", "echarts/renderers"] },
  plugins: [tailwindcss(), react({ include: /\.(jsx|tsx)$/ }), wails("./bindings")],
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
    // 不设 manualChunks：手动分组会连带吞掉 tslib 等共享依赖，或把仅懒加载页用的库并进首屏 vendor，
    // echarts / codemirror / highlight.js 会被拉回冷启动关键路径（用 scripts/startup-critical.mjs 核对）。
    chunkSizeWarningLimit: 600,
  },
});
