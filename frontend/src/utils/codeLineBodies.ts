import { highlightFileLines } from "@/utils/codeHighlight";
import { plainCodeLines } from "@/utils/plainCode";

/** 首屏：纯文本行（快）。 */
export function plainLineBodies(text: string): string[] {
  return plainCodeLines(text);
}

/** 异步高亮后的行；超大文件走 plain。 */
export function highlightLineBodies(text: string, path: string): string[] {
  return highlightFileLines(text, path);
}
