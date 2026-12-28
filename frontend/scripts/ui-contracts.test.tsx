import { expect, test } from "bun:test";
import { renderToStaticMarkup as render } from "react-dom/server";
import { StatusLed } from "../src/react/components/notify/incident-detail";
import type { Incident } from "../src/react/lib/alert-incidents";
import { Badge } from "../src/react/components/ui/badge";
import { Button } from "../src/react/components/ui/button";
import { Card } from "../src/react/components/ui/card";
import { Checkbox } from "../src/react/components/ui/checkbox";
import { Progress } from "../src/react/components/ui/progress";
import { RadioGroup } from "../src/react/components/ui/radio-group";
import { Select } from "../src/react/components/ui/select";
import { SheetLayer, SheetOverlay, SheetPanel } from "../src/react/components/ui/sheet";
import { Switch } from "../src/react/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "../src/react/components/ui/table";
import { cn } from "../src/react/lib/utils";

test("工具栏控件可替换尺寸，菜单与导航行不继承操作按钮的状态和外观", () => {
  const primary = render(<Button variant="primary" className="h-9 rounded-panel">连接</Button>);
  expect(primary).toContain('type="button"');
  expect(primary).toContain('data-variant="primary"');
  expect(primary).toContain("h-9");
  expect(primary).not.toContain("h-8");
  expect(primary).not.toContain("rounded-control");
  expect(cn("rounded-panel h-table-row gap-card", "rounded-tag h-8 gap-3")).toBe("rounded-tag h-8 gap-3");
  const menu = render(<Button variant="menu" className="h-9" role="menuitem" disabled>重命名</Button>);
  expect(menu).toContain('role="menuitem"');
  expect(menu).toContain('disabled=""');
  expect(menu).not.toContain("data-variant");
  expect(menu).not.toContain("h-8");
  const item = render(<Button asChild variant="row"><a href="#host">主机</a></Button>);
  expect(item).toStartWith("<a ");
  expect(item).not.toContain("<button");
  expect(item).not.toContain("type=");
});

test("表格保留原生父子关系、列跨度和虚拟行索引，滚动视口留给页面", () => {
  const html = render(
    <Table>
      <TableHeader><TableRow><TableHead aria-sort="descending">主机</TableHead></TableRow></TableHeader>
      <TableBody><TableRow data-index={27}><TableCell colSpan={2}>示例</TableCell></TableRow></TableBody>
    </Table>,
  );
  expect(html.replace(/<([a-z]+) [^>]+>/g, "<$1>")).toBe(
    "<table><thead><tr><th>主机</th></tr></thead><tbody><tr><td>示例</td></tr></tbody></table>",
  );
  expect(html).toContain('aria-sort="descending"');
  expect(html).toContain('data-index="27"');
  expect(html).toMatch(/colspan="2"/i);
});

test("多选框保留可提交的原生值与半选提示，忙碌开关禁用操作", () => {
  const html = render(
    <Checkbox name="hosts" value="example" variant="matrix" checked={false} indeterminate onCheckedChange={() => {}}>
      示例
    </Checkbox>,
  );
  expect(html).toStartWith("<label ");
  expect(html.match(/<input\b/g)).toHaveLength(1);
  expect(html).toContain('type="checkbox"');
  expect(html).toContain('name="hosts"');
  expect(html).toContain('value="example"');
  expect(html).toContain('aria-checked="mixed"');
  expect(html).not.toContain(' checked=""');
  const busy = render(<Switch checked loading onCheckedChange={() => {}}>自动刷新</Switch>);
  const control = busy.match(/<button[^>]*>/)?.[0] || "";
  for (const attr of ['role="switch"', 'aria-checked="true"', 'aria-busy="true"', 'disabled=""']) expect(control).toContain(attr);
});

test("分段单选只在当前项停留，浏览器不必先聚焦整个分组", () => {
  const html = render(
    <RadioGroup value="b" aria-label="时间" onChange={() => {}} options={[
      { value: "a", label: "实时" }, { value: "b", label: "30 分钟" }, { value: "c", label: "1 小时", disabled: true },
    ]} />,
  );
  const items = html.match(/<button[^>]*>/g) || [];
  expect(items).toHaveLength(3);
  expect(items.filter((el) => /tabindex="0"/i.test(el))).toEqual([items[1]]);
  expect(items[1]).toContain('aria-checked="true"');
  expect(items[2]).toContain('disabled=""');
});

test("下拉框保留数字值、富文本与自定义触发器", () => {
  const props = { value: 42, onChange: () => {}, options: [{ value: 42, label: <strong>主机</strong> }] };
  const plain = render(<Select {...props} />);
  expect(plain).toMatch(/<button[^>]+role="combobox"/);
  expect(plain).toContain("<strong>主机</strong>");
  expect(plain).toContain('aria-expanded="false"');
  expect(plain).not.toContain('role="listbox"');
  const custom = render(
    <Select {...props} disabled aria-label="挂载点" trigger={<Button>根分区</Button>} />,
  );
  expect(custom).toContain('role="combobox"');
  expect(custom).toContain('aria-label="挂载点"');
  expect(custom).toContain('disabled=""');
  expect(custom).toContain("根分区");
  expect(custom.match(/<button/g)).toHaveLength(1);
});

test("抽屉遮罩可单独关闭，停靠面板保留当前挂载点和宽度", () => {
  const html = render(
    <SheetLayer>
      <SheetOverlay aria-label="关闭预览" />
      <SheetPanel variant="dock" aria-label="编辑主机" />
    </SheetLayer>,
  );
  expect(html).toMatch(/^<div[^>]*><button[^>]*><\/button><aside[^>]*><\/aside><\/div>$/);
  expect(html).toContain('aria-label="关闭预览"');
  expect(html).toContain('aria-label="编辑主机"');
  expect(html).toContain('data-slot="sheet-overlay"');
  expect(html).toContain('data-slot="sheet-content"');
  expect(html).toContain("w-[380px]");
});

test("卡片和标签保留调用者指定的语义元素，进度指示支持原生和 ARIA 两种值域", () => {
  const html = render(
    <Card asChild variant="plain"><section><Badge asChild variant="ok"><strong>正常</strong></Badge></section></Card>,
  );
  expect(html).toMatch(/^<section[^>]*><strong[^>]*>正常<\/strong><\/section>$/);
  expect(render(<Progress variant="native" max={8} value={2} />)).toMatch(/^<progress[^>]*><\/progress>$/);
  const progress = render(<Progress aria-label="完成数" max={8} value={2} />);
  expect(progress).toContain('aria-valuemax="8"');
  expect(progress).toContain('aria-valuenow="2"');
  expect(progress).toContain("translateX(-75%)");
});

test("下拉选项能区分空串、数字和同名字符串", () => {
  const options = [
    { value: "", label: "未分组" },
    { value: 1, label: "数字分组" },
    { value: "1", label: "文本分组" },
  ];
  for (const { value, label } of options) {
    const html = render(<Select<string | number> value={value} options={options} onChange={() => {}} />);
    expect(html.match(/<button.*?<\/button>/)?.[0]).toContain(label);
  }
});

test("从消息定位到订阅时，主机和指标标签在可聚焦的复选框上", () => {
  const html = render(<Checkbox variant="matrix" aria-label="demo diskIO" checked onChange={() => {}} />);
  const control = html.match(/<button[^>]*>/)?.[0];
  expect(control).toContain('role="checkbox"');
  expect(control).toContain('aria-label="demo diskIO"');
  expect(control).not.toContain("disabled");
});

test("消息状态用色块和文字同时表达，恢复后的历史等级不覆盖恢复状态", () => {
  const incident: Incident = {
    id: "a", host: "web", kind: "cpu", service: "", status: "active", level: "danger",
    startAt: 1, lastAt: 1, endAt: 0, unread: true, repeats: [], channels: [], eventIds: ["a"],
  };
  for (const [props, label, tone] of [
    [{}, "进行中", "bg-danger"],
    [{ level: "warn" }, "进行中", "bg-warn"],
    [{ status: "resolved" }, "已回落", "bg-success"],
    [{ status: "unclosed" }, "未记录恢复", "bg-line-strong"],
    [{ status: "notice", kind: "cert" }, "到期提醒", "bg-warn"],
  ] as const) {
    const html = render(<StatusLed inc={{ ...incident, ...props }} />);
    expect(html).toContain(label);
    expect(html).toContain(tone);
    expect(html).toContain("size-2");
  }
});
