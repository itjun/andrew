import { LegacyGridContainLabel } from "echarts/features";
import { use } from "echarts/core";
import { CanvasRenderer } from "echarts/renderers";
import { LineChart } from "echarts/charts";
import { GridComponent, TooltipComponent, LegendPlainComponent, DataZoomInsideComponent,
  MarkLineComponent, MarkAreaComponent, VisualMapPiecewiseComponent } from "echarts/components";

// 保留原来 containLabel 的测量方式，窄窗口下纵轴标签与绘图区不能重叠。
use([LegacyGridContainLabel, CanvasRenderer, LineChart, GridComponent, TooltipComponent, LegendPlainComponent,
  DataZoomInsideComponent, MarkLineComponent, MarkAreaComponent, VisualMapPiecewiseComponent]);

export { init, connect } from "echarts/core";
