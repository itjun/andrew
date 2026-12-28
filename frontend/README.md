# Andrew 前端

桌面端使用 Go、Wails 3 和 React 19。业务数据通过 `src/api/index.ts` 调用 Wails 生成的 `bindings/andrew/`，组件无需访问原生绑定。

## 组件和样式

- `components.json` 配置 shadcn/ui 的 New York 风格。组件源码在 `src/react/components/ui/`，页面通过 `@/react/components/ui/*` 引入。更新组件时保留 Andrew 的尺寸、焦点规则、动画和受控事件。
- Tailwind CSS v4 通过 Vite 编译。`src/react/styles/globals.css` 定义配色、字体、间距、动效和系统窗口材质。`@theme inline` 将组件语义色映射到当前区域的色板，常规主题和麦芽黄共享同一套组件。
- 按钮、输入框和标签通过变体适配工作台。合并工具类使用 `@/react/lib/utils` 的 `cn`，支持项目的自定义圆角、表格行与表头高度、区块间距。
- 对话框、开关、单选组、滑块和 Agent 安装进度使用 Radix 原语。多选框保留原生表单值和半选状态。表格直接输出 `table`，页面管理滚动容器和吸顶。长表通过 `VirtualTableBody` 复用 TanStack Virtual。表格、cmdk 主机搜索、Ctrl+Tab 主机网格和 Agent 批量进度共用 48 项阈值。批量进度通过 TanStack Virtual 测量每行高度并锚定末端，进度汇总与屏外失败播报保留在滚动区外。搜索、字体选择和两个主机网格共用 `focusableRange`。Ctrl+Tab 按可用宽度换列，保留键盘选中项，连接变化后丢弃对应缩略图。两处 cmdk 列表都用 `syncActiveOption` 同步当前选项。监视事件超过 48 行时仅渲染可见区域、缓冲行和用于保持列宽的代表行。通过 `focusableRows` 标明可操作行，保留首尾以及当前焦点相邻的可操作行，支持连续正反向 Tab。进程的识别依据等说明行不占焦点，展开后按实际高度测量。抽屉沿用各区域的挂载位置和退场动效。
- 资源圆环、分段仪表、趋势图和带时间的日期范围选择器按 [Andrew 设计规范](../docs/design/specification.md) 实现。日期运算与格式化使用 React DayPicker 的 `defaultDateLib`。时、分各用一个 `RadioGroup`，Tab 切列，上下方向键改值。
- 操作结果使用 `useFlashMessage`，由全局 Sonner 显示最新一条。常驻说明和表单错误继续用 `Notice`。共用的复制操作通过 `copyWithFeedback` 显示结果，按钮内反馈使用 `useCopyFeedback`。
- 主机卡片通过 Zustand 的 `createHostCardSelector` 订阅本页主机。列表、统计和高亮共用同一份结果。连接、采样和详情的有效期由 `hostCardModel.ts` 统一判断，轮询调度仍由 `HostCardPoller` 负责。
- TanStack Query 的纯本机桥接使用 `networkMode: "always"`，内置 Agent 版本、企微消息预览和按需加载的图表引擎离线可用。单台主机菜单打开时只预取初始化窗口的本地代码，选中“初始化”后才检查主机。公网探测和远程请求各自保留原来的联网策略。
- 文件栏和磁盘页通过 `src/utils/storagePath.ts` 拆分路径。Windows 盘符和 UNC 共享根各自作为整体，远端 POSIX 目录只用正斜杠分段。SFTP 目录历史、传输进度和文件操作按连接版本隔离。创建操作只发送一次，结果不明时回读原目录再决定是否重试。
- `useHostTarget` 通过会话中的连接版本判断请求结果是否仍有效。切页后仍处理原连接的传输反馈和超时回读。主机保存后移动分组使用保存结果里的 `connectionId`，失败重试沿用同一版本。
- 远程工具的缓存和页面按 `connectionId` 隔离。应用页保留旧监视配置的只读草稿，服务详情仍按连接清空。主机和端口不变的别名修改保留证书提醒去重记录。旧记录首次启动时按当前地址、端口及代理补齐目标标识，无法确定目标的记录不沿用。
- 本机和远端软件源共用 `AptSourcesPage` 和 `TextFileList`。日志级别、进程类型和组件分类复用 `RadioGroup`。开关使用 Radix 的 `onCheckedChange`。
- 主机和应用日志复用 `LogFilters`。预览通过 `splitTextLines` 统一识别 LF、CRLF 和 CR，复制和写回保留原文。`VirtualCodePane` 首次只转义可见行和缓冲行，异步高亮保留跨行语法。
- 本机和 SFTP 文本预览超过 512 KiB 时不返回可转换版本。删除证书由 Agent 通过 `POST /op/delete-certificate` 核对证书和私钥，旧 Agent 仍可查看证书，缺少版本信息时禁用删除。面板不再发送按路径删除的请求。
- SSH 配置差异使用 `fast-myers-diff` 定位公共行。保留换行符、两侧行号和可选中的代码，只有连续相同的内容才折叠。

## 本地开发与检查

```bash
cd frontend
bun install --frozen-lockfile
bun run dev
bun run type-check
bun run type-check:scripts
bun run test
bun run build
bun run verify:shell
```

`type-check` 检查应用和 Wails 绑定。`type-check:scripts` 用单独的 Bun 类型环境检查测试与交互样例中的 TypeScript。只检查共享控件可运行 `bun test --isolate scripts/ui-contracts.test.tsx`。生产构建输出到 `frontend/dist/`，供 Wails 嵌入。`verify:shell` 会读取该目录，需在构建后运行。

交互回归使用 Playwright 和模拟数据，不连接真实主机。首次运行前用 `bun run playwright install --only-shell chromium webkit` 下载浏览器，再执行 `bun run test:interactions`。脚本会启动本地 Vite 服务，检查提示、菜单回焦、长列表、主机切换、离线操作和写入失败后的重试。Windows 路径使用模拟数据。结束时关闭服务。
