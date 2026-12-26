import type { AppOs } from "@/react/lib/platform";

export const SETTINGS_SECTIONS = [
  { id: "look", label: "外观" },
  { id: "app", label: "应用" },
  { id: "shortcuts", label: "热键" },
  { id: "about", label: "关于" },
] as const;

export function settingsShortcuts(os: AppOs) {
  const mac = os === "mac";
  return [
    { label: "打开设置", keys: mac ? ["⌘ ,"] : ["Ctrl+,"] },
    { label: "重新载入当前页面", keys: mac ? ["⌘ R"] : ["Ctrl+R"] },
    { label: "打开远程主机", keys: mac ? ["⌘ O"] : ["Ctrl+O"] },
    { label: "切换已打开主机", keys: ["Ctrl+Tab", "Ctrl+Shift+Tab"] },
  ];
}
