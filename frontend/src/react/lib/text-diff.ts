import { lcs } from "fast-myers-diff";

export type TextDiffLine = {
  kind: "same" | "removed" | "added";
  text: string;
  beforeLine?: number;
  afterLine?: number;
};

/** 先排除另一侧没有的行。只把可能相同的行号交给 Myers，保留原文位置用于回填。 */
function candidateIndices(lines: string[], other: string[]) {
  const present = new Set(other);
  const indices: number[] = [];
  lines.forEach((line, i) => {
    if (present.has(line)) indices.push(i);
  });
  return indices;
}

/** 保留换行符参与比较，避免把空文件、末尾换行和 CRLF 的变化漏掉。 */
export function diffTextLines(before: string, after: string): TextDiffLine[] {
  const left = before.match(/[^\r\n]*(?:\r\n|\r|\n)|[^\r\n]+$/g) || [];
  const right = after.match(/[^\r\n]*(?:\r\n|\r|\n)|[^\r\n]+$/g) || [];
  const a = candidateIndices(left, right);
  const b = candidateIndices(right, left);
  const rows: TextDiffLine[] = [];
  let i = 0, j = 0;
  function changesTo(endLeft: number, endRight: number) {
    while (i < endLeft) {
      rows.push({ kind: "removed", text: left[i], beforeLine: i + 1 });
      i++;
    }
    while (j < endRight) {
      rows.push({ kind: "added", text: right[j], afterLine: j + 1 });
      j++;
    }
  }
  for (const [x, y, count] of lcs(a, b, (u, v) => left[a[u]] === right[b[v]])) {
    for (let k = 0; k < count; k++) {
      changesTo(a[x + k], b[y + k]);
      rows.push({ kind: "same", text: left[i], beforeLine: i + 1, afterLine: j + 1 });
      i++;
      j++;
    }
  }
  changesTo(left.length, right.length);
  return rows;
}

/** 差异前后各保留三行上下文，连续的相同行用数量代替。 */
export function diffContext(rows: TextDiffLine[]): (TextDiffLine | number)[] {
  const result: (TextDiffLine | number)[] = [];
  let i = 0;
  while (i < rows.length) {
    if (rows[i].kind !== "same") {
      result.push(rows[i++]);
      continue;
    }
    const start = i;
    while (i < rows.length && rows[i].kind === "same") i++;
    const from = start === 0 ? start : Math.min(start + 3, i);
    const to = i === rows.length ? i : Math.max(from, i - 3);
    result.push(...rows.slice(start, from));
    if (to > from) result.push(to - from);
    result.push(...rows.slice(to, i));
  }
  return result;
}
