import { expect, test } from "bun:test";
import { renderToStaticMarkup as render } from "react-dom/server";
import { Badge } from "../src/react/components/ui/badge";
import { Button } from "../src/react/components/ui/button";
import { Card } from "../src/react/components/ui/card";
import { Checkbox } from "../src/react/components/ui/checkbox";
import { NativeSelect, NativeSelectOption } from "../src/react/components/ui/native-select";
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
  const busy = render(<Switch checked loading onChange={() => {}}>自动刷新</Switch>);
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

test("带筛选的下拉框使用输入焦点，普通下拉框保留数字值和富文本", () => {
  const props = { value: 42, onChange: () => {}, options: [{ value: 42, label: <strong>主机</strong> }] };
  const plain = render(<Select {...props} />);
  expect(plain).toMatch(/<button[^>]+role="combobox"/);
  expect(plain).toContain("<strong>主机</strong>");
  const filter = render(<Select filterable {...props} />);
  expect(filter).toMatch(/<input[^>]+role="combobox"/);
  expect(filter).not.toContain("<button");
  expect(filter).toContain('aria-expanded="false"');
  expect(filter).not.toContain('role="listbox"');
  const native = render(
    <NativeSelect defaultValue="y">
      <NativeSelectOption value="n">否</NativeSelectOption>
      <NativeSelectOption value="y">是</NativeSelectOption>
    </NativeSelect>,
  );
  expect(native).toMatch(/<option[^>]*selected=""[^>]*>是<\/option>/);
});

test("抽屉遮罩可单独关闭，面板保留当前挂载点和退场状态", () => {
  const html = render(
    <SheetLayer>
      <SheetOverlay data-open="false" aria-label="关闭预览" />
      <SheetPanel variant="dock" data-open="false" aria-label="编辑主机" />
    </SheetLayer>,
  );
  expect(html).toMatch(/^<div[^>]*><button[^>]*><\/button><aside[^>]*><\/aside><\/div>$/);
  expect(html).toContain('aria-label="关闭预览"');
  expect(html).toContain('aria-label="编辑主机"');
  expect(html.match(/data-open="false"/g)).toHaveLength(2);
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
