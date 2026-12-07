/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
import { VChart } from "@visactor/react-vchart";
import {
  Activity,
  Cpu,
  HardDrive,
  MemoryStick,
  Network,
  RefreshCw,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { IconBadge } from "@/components/ui/icon-badge";
import { useTheme } from "@/context/theme-provider";
import { VCHART_OPTION } from "@/lib/vchart";

import { getSystemLiveMetricHistory, getSystemLiveMetrics } from "../api";
import type { SystemLiveMetric, SystemLiveMetrics } from "../types";

const HISTORY_WINDOW_SEC = 30 * 60;
const MAX_POINTS = 1800;

type MetricPoint = {
  ts: number;
  time: string;
  cpu: number;
  memory: number;
  disk: number;
  netRx: number;
  netTx: number;
  load1: number;
  diskRead: number;
  diskWrite: number;
  processes: number;
  bytesRxTotal: number;
  bytesTxTotal: number;
};

function toPoint(m: SystemLiveMetric | SystemLiveMetrics): MetricPoint {
  const ts = "timestamp" in m && m.timestamp ? m.timestamp : Math.floor(Date.now() / 1000);
  return {
    ts,
    time: new Date(ts * 1000).toLocaleTimeString("zh-CN", { hour12: false }),
    cpu: Number((m.cpu_percent ?? 0).toFixed(1)),
    memory: Number((m.memory_percent ?? 0).toFixed(1)),
    disk: Number((m.disk_percent ?? 0).toFixed(1)),
    netRx: Math.round(m.net_rx_bps ?? 0),
    netTx: Math.round(m.net_tx_bps ?? 0),
    load1: Number((m.load1 ?? 0).toFixed(2)),
    diskRead: Math.round(m.disk_read_bps ?? 0),
    diskWrite: Math.round(m.disk_write_bps ?? 0),
    processes: m.process_count ?? 0,
    bytesRxTotal: m.net_rx_total ?? 0,
    bytesTxTotal: m.net_tx_total ?? 0,
  };
}

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  return `${(bytes / Math.pow(1024, i)).toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}

function formatRate(bps: number): string {
  if (!bps || bps <= 0) return "0 B/s";
  const units = ["B/s", "KB/s", "MB/s", "GB/s"];
  const i = Math.min(Math.floor(Math.log(bps) / Math.log(1024)), units.length - 1);
  return `${(bps / Math.pow(1024, i)).toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}

// 网络速率按兆比特每秒计：后端给的是字节/秒，乘 8 换成 bit 再除 1e6。
function formatMbps(bytesPerSec: number): string {
  if (!bytesPerSec || bytesPerSec <= 0) return "0 Mbps";
  const mbps = (bytesPerSec * 8) / 1_000_000;
  return `${mbps.toFixed(mbps < 10 ? 2 : 1)} Mbps`;
}

// 数值从旧值平滑补间到新值，避免每秒数字跳变闪烁。
// 尊重 prefers-reduced-motion，首次渲染直接显示目标值。
function AnimatedNumber(props: {
  value: number;
  format: (v: number) => string;
  className?: string;
  duration?: number;
}) {
  const { value, format, className, duration = 500 } = props;
  const [display, setDisplay] = useState(value);
  const fromRef = useRef(value);
  const rafRef = useRef<number | null>(null);

  useEffect(() => {
    const from = fromRef.current;
    if (from === value) return;

    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (reduce) {
      fromRef.current = value;
      setDisplay(value);
      return;
    }

    const start = performance.now();
    const step = (now: number) => {
      const progress = Math.min((now - start) / duration, 1);
      const eased = 1 - Math.pow(1 - progress, 3);
      const current = from + (value - from) * eased;
      setDisplay(current);
      if (progress < 1) {
        rafRef.current = requestAnimationFrame(step);
      } else {
        fromRef.current = value;
      }
    };
    rafRef.current = requestAnimationFrame(step);
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    };
  }, [value, duration]);

  return <span className={className}>{format(display)}</span>;
}

function useChartTheme() {
  const { resolvedTheme } = useTheme();
  const [themeReady, setThemeReady] = useState(false);
  const promiseRef = useRef<Promise<
    (typeof import("@visactor/vchart"))["ThemeManager"]
  > | null>(null);
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      setThemeReady(false);
      if (!promiseRef.current) {
        promiseRef.current = import("@visactor/vchart").then((m) => m.ThemeManager);
      }
      const ThemeManager = await promiseRef.current;
      ThemeManager.setCurrentTheme(resolvedTheme === "dark" ? "dark" : "light");
      if (!cancelled) setThemeReady(true);
    })();
    return () => {
      cancelled = true;
    };
  }, [resolvedTheme]);
  // key 只跟主题相关：主题切换时才重建实例，数据更新走 VChart 增量 diff
  const chartKey = [resolvedTheme, themeReady ? "ready" : "pending"].join("-");
  return { resolvedTheme, themeReady, chartKey };
}

// 照抄数据看板的面积图 spec，换成整机时序数据 + 更新动画
function AreaTimeseriesChart(props: {
  points: MetricPoint[];
  keys: Array<{ key: keyof MetricPoint; label: string }>;
  valueFormat?: (v: number) => string;
  axisFormatter?: (v: number) => string;
}) {
  const { t } = useTranslation();
  const { resolvedTheme, themeReady, chartKey } = useChartTheme();
  const values = useMemo(() => {
    const out: Array<{ Time: string; Type: string; Value: number }> = [];
    for (const p of props.points) {
      for (const k of props.keys) {
        out.push({ Time: p.time, Type: t(k.label), Value: Number(p[k.key]) || 0 });
      }
    }
    return out;
  }, [props.points, props.keys, t]);

  const spec = useMemo(
    () => ({
      type: "area",
      data: [{ id: "liveArea", values }],
      xField: "Time",
      yField: "Value",
      seriesField: "Type",
      stack: false,
      legends: { visible: true, selectMode: "single" },
      area: { style: { fillOpacity: 0.25 } },
      line: { style: { lineWidth: 2, curveType: "monotone" } },
      point: { visible: false },
      background: { fill: "transparent" },
      animation: true,
      // 数据更新时平滑过渡（只改 duration/easing，走 VChart 默认增量 diff）
      animationUpdate: { duration: 300, easing: "easeOutQuad" },
      animationEnter: { duration: 300, easing: "easeOutQuad" },
      animationExit: { duration: 200 },
      // 鼠标滚轮/触摸双指缩放 + 拖动滑块调整时间范围
      dataZoom: [
        {
          orient: 'bottom',
          filterMode: 'axis',
          roam: true,
          minSpan: 0.02,
          maxSpan: 1,
        },
      ],
      axes: [
        { orient: 'bottom', type: 'band' },
        {
          orient: 'left',
          type: 'linear',
          label: {
            formatMethod: (value: number) =>
              props.axisFormatter ? props.axisFormatter(value) : String(value),
          },
        },
      ],
      tooltip: {
        mark: {
          content: [
            {
              key: (datum: Record<string, unknown>) => datum?.Type,
              value: (datum: Record<string, unknown>) =>
                props.valueFormat ? props.valueFormat(Number(datum?.Value) || 0) : Number(datum?.Value) || 0,
            },
          ],
        },
        dimension: {
          content: [
            {
              key: (datum: Record<string, unknown>) => datum?.Type,
              value: (datum: Record<string, unknown>) =>
                props.valueFormat ? props.valueFormat(Number(datum?.Value) || 0) : Number(datum?.Value) || 0,
            },
          ],
        },
      },
    }),
    [values, props.valueFormat, props.axisFormatter]
  );

  return (
    <div className="h-[300px] p-1.5 sm:h-96 sm:p-2">
      {themeReady && (
        <VChart
          key={chartKey}
          spec={{
            ...spec,
            theme: resolvedTheme === "dark" ? "dark" : "light",
            background: "transparent",
          }}
          option={VCHART_OPTION}
          skipFunctionDiff
        />
      )}
    </div>
  );
}

const PERCENT_KEYS = [
  { key: "cpu" as const, label: "CPU" },
  { key: "memory" as const, label: "Memory" },
  { key: "disk" as const, label: "Disk" },
];
const NET_KEYS = [
  { key: "netRx" as const, label: "Download" },
  { key: "netTx" as const, label: "Upload" },
];

export function SystemLiveMetrics() {
  const { t } = useTranslation();
  const [points, setPoints] = useState<MetricPoint[]>([]);
  const [latest, setLatest] = useState<SystemLiveMetrics | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    const to = Math.floor(Date.now() / 1000);
    const from = to - HISTORY_WINDOW_SEC;
    void getSystemLiveMetricHistory(from, to)
      .then((res) => {
        if (cancelled) return;
        setPoints((res.data ?? []).map(toPoint).slice(-MAX_POINTS));
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    const tick = async () => {
      try {
        const res = await getSystemLiveMetrics();
        if (cancelled || !res.data) return;
        const m = res.data;
        setLatest(m);
        const p = toPoint(m);
        setPoints((prev) => {
          if (prev.length && prev[prev.length - 1].ts === p.ts) {
            return [...prev.slice(0, -1), p];
          }
          const arr = [...prev, p];
          return arr.length > MAX_POINTS ? arr.slice(arr.length - MAX_POINTS) : arr;
        });
      } catch {
        // 忽略单次采样失败
      }
    };
    void tick();
    const timer = setInterval(tick, 1000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, []);

  const visible = points.slice(-1800);
  const pctFormat = (v: number) => `${v.toFixed(1)}%`;
  const rateFormat = (v: number) => formatRate(v);
  const netRateFormat = (v: number) => formatMbps(v);
  const bytesFormat = (v: number) => formatBytes(v);
  const plain2 = (v: number) => v.toFixed(2);
  const intFormat = (v: number) => Math.round(v).toLocaleString();

  return (
    <div className="overflow-hidden rounded-lg border">
      <div className="flex w-full flex-col gap-1.5 border-b px-3 py-2 sm:gap-3 sm:px-5 sm:py-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex items-center gap-2">
          <IconBadge tone="success" size="sm">
            <Activity />
          </IconBadge>
          <div className="text-sm font-semibold">{t("Live Server Metrics")}</div>
          <span className="text-muted-foreground text-xs">
            {t("Whole server")} · {t("30-day history")}
          </span>
        </div>
        <div className="flex items-center gap-2">
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-600 dark:text-emerald-400">
            <span className="relative flex h-2 w-2">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
              <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-500" />
            </span>
            {t("Live")}
          </span>
          <button
            type="button"
            onClick={() => {
              const to = Math.floor(Date.now() / 1000);
              void getSystemLiveMetricHistory(to - HISTORY_WINDOW_SEC, to).then((res) => {
                setPoints((res.data ?? []).map(toPoint).slice(-MAX_POINTS));
              });
            }}
            className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1 text-xs"
            title={t("Refresh history")}
          >
            <RefreshCw className="size-3.5" />
          </button>
        </div>
      </div>

      <div className="space-y-4 p-3 sm:p-5">
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <div className="rounded-lg border p-3">
            <div className="text-muted-foreground flex items-center gap-1.5 text-xs">
              <Cpu className="h-3.5 w-3.5" /> {t("CPU")}
            </div>
            <div className="mt-1 text-2xl font-semibold tabular-nums">
              <AnimatedNumber value={latest?.cpu_percent ?? 0} format={pctFormat} />
            </div>
            <div className="text-muted-foreground text-xs">
              {t("Load")} <AnimatedNumber value={latest?.load1 ?? 0} format={plain2} />
            </div>
          </div>
          <div className="rounded-lg border p-3">
            <div className="text-muted-foreground flex items-center gap-1.5 text-xs">
              <MemoryStick className="h-3.5 w-3.5" /> {t("Memory")}
            </div>
            <div className="mt-1 text-2xl font-semibold tabular-nums">
              <AnimatedNumber value={latest?.memory_percent ?? 0} format={pctFormat} />
            </div>
            <div className="text-muted-foreground text-xs">
              <AnimatedNumber value={latest?.memory_used ?? 0} format={bytesFormat} /> /{" "}
              <AnimatedNumber value={latest?.memory_total ?? 0} format={bytesFormat} />
            </div>
          </div>
          <div className="rounded-lg border p-3">
            <div className="text-muted-foreground flex items-center gap-1.5 text-xs">
              <HardDrive className="h-3.5 w-3.5" /> {t("Disk")}
            </div>
            <div className="mt-1 text-2xl font-semibold tabular-nums">
              <AnimatedNumber value={latest?.disk_percent ?? 0} format={pctFormat} />
            </div>
            <div className="text-muted-foreground text-xs">
              <AnimatedNumber value={latest?.disk_used ?? 0} format={bytesFormat} /> /{" "}
              <AnimatedNumber value={latest?.disk_total ?? 0} format={bytesFormat} />
            </div>
          </div>
          <div className="rounded-lg border p-3">
            <div className="text-muted-foreground flex items-center gap-1.5 text-xs">
              <Network className="h-3.5 w-3.5" /> {t("Network")}
            </div>
            <div className="mt-1 text-sm font-semibold tabular-nums">
              ↓ <AnimatedNumber value={latest?.net_rx_bps ?? 0} format={netRateFormat} />
            </div>
            <div className="text-sm font-semibold tabular-nums">
              ↑ <AnimatedNumber value={latest?.net_tx_bps ?? 0} format={netRateFormat} />
            </div>
            <div className="text-muted-foreground text-xs">
              {t("Cumulative")} ↓ <AnimatedNumber value={latest?.net_rx_total ?? 0} format={bytesFormat} /> · ↑{" "}
              <AnimatedNumber value={latest?.net_tx_total ?? 0} format={bytesFormat} />
            </div>
          </div>
        </div>

        <div className="text-muted-foreground grid grid-cols-3 gap-3 text-xs">
          <div>
            {t("Disk I/O")}: ↓ <AnimatedNumber value={latest?.disk_read_bps ?? 0} format={rateFormat} /> · ↑{" "}
            <AnimatedNumber value={latest?.disk_write_bps ?? 0} format={rateFormat} />
          </div>
          <div>
            {t("Processes")}: <AnimatedNumber value={latest?.process_count ?? 0} format={intFormat} />
          </div>
          <div>{t("Samples")}: {visible.length}</div>
        </div>

        <div className="overflow-hidden rounded-lg border">
          <div className="border-b px-3 py-2 text-sm font-semibold sm:px-5">
            {t("CPU / Memory / Disk (%)")}
          </div>
          <AreaTimeseriesChart points={visible} keys={PERCENT_KEYS} valueFormat={pctFormat} />
        </div>

        <div className="overflow-hidden rounded-lg border">
          <div className="border-b px-3 py-2 text-sm font-semibold sm:px-5">
            {t("Network Rate")}
          </div>
          <AreaTimeseriesChart points={visible} keys={NET_KEYS} valueFormat={netRateFormat} axisFormatter={netRateFormat} />
        </div>

        <div className="text-muted-foreground text-xs">
          {loading
            ? t("Loading history...")
            : t("Showing last {{count}} samples", { count: visible.length })}
        </div>
      </div>
    </div>
  );
}
