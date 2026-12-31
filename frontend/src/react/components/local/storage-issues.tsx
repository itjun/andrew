import { useState } from "react";
import { X } from "lucide-react";
import type { localsys } from "@/api";
import { Button } from "../ui/button";
import { Dialog, DialogContent, DialogTitle } from "../ui/dialog";
import { Input } from "../ui/input";
import { RadioGroup } from "../ui/radio-group";

const categories: Record<string, string> = {
  permission: "文件权限不足",
  policy: "系统限制",
  limited: "受限扫描跳过",
  missing: "路径已不存在",
  other: "其他错误",
  legacy: "旧版记录",
};
const pageSize = 50;

export function StorageIssues({ status, label = "查看详情" }: { status: localsys.StorageStatus; label?: string }) {
  const [open, setOpen] = useState(false);
  if (!status.deniedDirs || status.state !== "done") return null;
  return <>
    <Button variant="plain" className="shrink-0 text-link" onClick={() => setOpen(true)}>{label}</Button>
    <Dialog open={open} onOpenChange={setOpen}>
      {open && <IssueList status={status} close={() => setOpen(false)} />}
    </Dialog>
  </>;
}

function IssueList({ status, close }: { status: localsys.StorageStatus; close: () => void }) {
  const [category, setCategory] = useState("all");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(0);
  const issues = status.accessIssues ?? [];
  const counts = new Map<string, number>();
  for (const issue of issues) counts.set(issue.category, (counts.get(issue.category) ?? 0) + 1);
  const options = [{ value: "all", label: "全部 " + issues.length }];
  for (const [value, label] of Object.entries(categories)) {
    if (counts.has(value)) options.push({ value, label: label + " " + counts.get(value) });
  }
  const keyword = query.trim().toLowerCase();
  const matches = issues.filter(issue => (category === "all" || category === issue.category) &&
    (!keyword || [issue.path, issue.code, issue.operation, issue.reason].some(text => text.toLowerCase().includes(keyword))));
  const pages = Math.max(1, Math.ceil(matches.length / pageSize));
  return <DialogContent aria-describedby={undefined} className="flex w-[min(760px,calc(100vw-32px))] flex-col gap-4">
    <div className="flex items-center justify-between">
      <DialogTitle>未能扫描的路径</DialogTitle>
      <Button variant="plain" aria-label="关闭" onClick={close}><X size={18} /></Button>
    </div>
    {status.deniedDirs > issues.length && <p className="text-sm text-muted">上次扫描共 {status.deniedDirs} 项，旧版仅保存了 {issues.length} 条。重新扫描可获取完整记录。</p>}
    <div className="overflow-x-auto shrink-0">
      <RadioGroup value={category} options={options} aria-label="按原因筛选" onChange={value => { setCategory(value); setPage(0); }} />
    </div>
    <Input type="search" aria-label="搜索路径或错误" placeholder="搜索路径、操作或错误码" className="w-full shrink-0"
      value={query} onChange={e => { setQuery(e.target.value); setPage(0); }} />
    <ul key={category + query + page} className="h-[45vh] min-h-24 overflow-auto divide-y divide-line select-text">
      {matches.slice(page * pageSize, (page + 1) * pageSize).map((issue, index) =>
        <li key={index} className="space-y-1 py-3 pr-2 wrap-anywhere">
          <div className="font-mono text-[13px] whitespace-pre-wrap">{issue.path}</div>
          <div className="flex flex-wrap gap-x-3 text-xs text-muted">
            <span className="text-ink">{categories[issue.category]}</span>
            <span>{issue.operation}</span><span>{issue.code} {issue.reason}</span>
          </div>
        </li>)}
      {!matches.length && <li className="py-8 text-center text-sm text-muted">没有匹配的记录</li>}
    </ul>
    <div className="flex items-center gap-3 text-xs text-muted">
      <span className="mr-auto">共 {matches.length} 项</span>
      {pages > 1 && <>
        <Button variant="plain" disabled={!page} onClick={() => setPage(page - 1)}>上一页</Button>
        <span>{page + 1} / {pages}</span>
        <Button variant="plain" disabled={page + 1 >= pages} onClick={() => setPage(page + 1)}>下一页</Button>
      </>}
    </div>
  </DialogContent>;
}
