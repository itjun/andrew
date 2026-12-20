import { useMemo, type CSSProperties } from "react";
import { textReaderStyles } from "@/react/components/text-reader";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/react/components/ui/table";
import { paletteTokens } from "@/react/lib/color-palettes";
import { diffContext, diffTextLines } from "@/react/lib/text-diff";

const lineNumberClass = "w-[1%] min-w-12 px-3 text-right text-muted select-none";

export function SshConfigDiff({ before, after }: { before: string; after: string }) {
  const rows = useMemo(() => diffTextLines(before, after), [before, after]);
  const context = useMemo(() => diffContext(rows), [rows]);
  const removed = rows.filter((row) => row.kind === "removed").length;
  const added = rows.filter((row) => row.kind === "added").length;
  return (
    <div className="flex min-h-0 flex-1 flex-col bg-graphite text-graphite-text" style={paletteTokens("dark") as CSSProperties}>
      <div className="flex shrink-0 flex-wrap gap-x-6 gap-y-2 bg-raised px-3 py-2 text-[12px]">
        <span className="text-danger">− 应用记录（{removed} 行）</span>
        <span className="text-info">+ 本机文件（{added} 行）</span>
      </div>
      <div className="min-h-0 flex-1 overflow-auto focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent" tabIndex={0} role="region" aria-label="SSH 配置差异">
        <Table className="text-start font-mono leading-6">
          <TableHeader>
            <TableRow className="*:sticky *:top-0 *:z-[1] *:h-table-head *:border-b *:border-line *:bg-graphite *:px-3 *:py-1 *:text-left *:font-sans *:text-xs *:leading-[normal] *:font-semibold *:whitespace-nowrap *:text-muted">
              <TableHead scope="col">应用</TableHead>
              <TableHead scope="col">本机</TableHead>
              <TableHead scope="col" aria-label="变化" />
              <TableHead scope="col">内容</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>{context.map((row, index) => typeof row === "number" ? (
            <TableRow key={index}>
              <TableCell colSpan={4} className="w-[1%] min-w-12 bg-raised px-3 py-1.5 text-left font-sans text-xs leading-[normal] text-muted select-none">⋯ {row} 行相同内容</TableCell>
            </TableRow>
          ) : (
            <TableRow key={index} data-line-kind={row.kind} className="group data-[line-kind=removed]:bg-danger-soft data-[line-kind=added]:bg-info-soft">
              <TableCell className={lineNumberClass}>{row.beforeLine}</TableCell>
              <TableCell className={lineNumberClass}>{row.afterLine}</TableCell>
              <TableCell className="w-[1%] min-w-6 px-1 text-center text-muted select-none group-data-[line-kind=removed]:text-danger group-data-[line-kind=added]:text-info">
                {row.kind === "removed" ? "−" : row.kind === "added" ? "+" : ""}
              </TableCell>
              <TableCell className="px-3 whitespace-pre [tab-size:4]">
                <code className="[font:inherit]">{row.text.replace(/[\r\n]+$/, "") || " "}</code>
                {row.kind !== "same" && (!row.text.endsWith("\n") || row.text.endsWith("\r\n")) ? (
                  <small className="ml-4 font-sans text-xs leading-[normal] text-muted">{row.text.endsWith("\r\n") ? "CRLF" : row.text.endsWith("\r") ? "CR" : "无末尾换行"}</small>
                ) : null}
              </TableCell>
            </TableRow>
          ))}</TableBody>
        </Table>
        {!removed && !added ? <p className={textReaderStyles.placeholder}>文件内容相同，文件状态有变化。</p> : null}
      </div>
    </div>
  );
}
