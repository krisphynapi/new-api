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
import {
  ChevronDown,
  ChevronRight,
  KeyRound,
  Layers3,
  Server,
  UserRound,
  Waypoints,
} from "lucide-react";
import {
  Fragment,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { useTranslation } from "react-i18next";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useSystemConfigStore } from "@/stores/system-config-store";

import { LOG_TYPE_ENUM } from "../constants";
import type { UsageLog } from "../data/schema";
import { parseLogOther } from "../lib/format";
import { CommonLogsStats } from "./common-logs-stats";
import { MAGPIE_FLIER, MAGPIE_HUB_BIRD_PATH } from "./magpie-routing-visuals";
import {
  ClientBrandIcon,
  clientBrandFromUserAgent,
  clientBrandLabel,
  clientLabelFromUserAgent,
  type ClientBrand,
} from "./usage-logs-route-client-icon";
import type { LogsViewAccess } from "./usage-logs-provider";

import "./usage-logs-route.css";

const ROUTE_LOG_LIMIT = 48;
const MAX_SOURCE_NODES = 5;
const NS = "http://www.w3.org/2000/svg";
const PALETTE = [
  "#d97757",
  "#bd8638",
  "#a59234",
  "#849e4a",
  "#5aa66c",
  "#25a98f",
  "#00a6b0",
  "#2e9fc9",
  "#5e95d7",
  "#858ad7",
  "#a47fca",
  "#bb77b1",
];

type Point = { x: number; y: number };
type Tip = Point & { tx: number; ty: number };
type Box = {
  l: number;
  r: number;
  t: number;
  b: number;
  cx: number;
  cy: number;
};
type Leg = { p: SVGPathElement; rev?: boolean; j?: () => void };

type Measured = {
  d: string;
  L?: number;
  tips: (Tip | null)[];
  pts: Point[];
  flat?: FlatPath | null;
  ends?: (Tip | null)[] | null;
};
type FlatPath = { xs: number[]; ys: number[]; len: number[] };

type SourceDimension = "token" | "client" | "account";

type SourceNode = {
  key: string;
  label: string;
  sublabel: string;
  count: number;
  latest: number;
  clientBrand?: ClientBrand;
};

type ModelNode = {
  key: string;
  groupKey: string;
  label: string;
  providers: string[];
  success: number;
  failure: number;
  count: number;
};

type GroupNode = {
  key: string;
  label: string;
  count: number;
  success: number;
  failure: number;
  models: ModelNode[];
};

type Flight = {
  key: string;
  logId: number;
  sourceKey: string;
  groupKey: string;
  modelKey: string;
  success: boolean;
  time: number;
  user: string;
  sourceLabel: string;
  account: string;
  client: string;
  clientBrand: ClientBrand;
  token: string;
  group: string;
  model: string;
  provider: string;
  requestId: string;
  promptTokens: number;
  completionTokens: number;
  useTime: number;
  isStream: boolean;
};

interface RouteExplorerProps {
  logs: UsageLog[];
  total: number;
  viewAccess: LogsViewAccess;
  loading?: boolean;
  onSwitchToList: () => void;
}

function isFailureLog(log: UsageLog): boolean {
  return log.type === LOG_TYPE_ENUM.ERROR || log.type === LOG_TYPE_ENUM.ANOMALY;
}

function providerOf(log: UsageLog): string {
  const name = log.channel_name?.trim();
  if (name) return name;
  return log.channel > 0 ? `#${log.channel}` : "—";
}

function userAgentOf(log: UsageLog): string {
  const other = parseLogOther(log.other || "");
  return typeof other?.user_agent === "string" ? other.user_agent.trim() : "";
}

function identifySource(
  log: UsageLog,
  dimension: SourceDimension,
  fallbackUser: string,
  fallbackToken: string,
  fallbackUnknown: string,
): {
  key: string;
  label: string;
  sublabel: string;
  account: string;
  client: string;
  clientBrand: ClientBrand;
} {
  const ua = userAgentOf(log);
  const token =
    log.token_name?.trim() ||
    (log.token_id > 0 ? `${fallbackToken} #${log.token_id}` : fallbackToken);
  const account =
    log.username?.trim() ||
    (log.user_id > 0 ? `${fallbackUser} #${log.user_id}` : fallbackUser);
  const client = ua || token;
  const clientBrand = clientBrandFromUserAgent(ua);
  const clientLabel = ua
    ? clientBrandLabel(clientBrand) ||
      clientLabelFromUserAgent(ua, fallbackUnknown)
    : fallbackUnknown;
  if (dimension === "account") {
    return {
      key: `account:${log.user_id || account}`,
      label: account,
      sublabel: clientLabel,
      account,
      client,
      clientBrand,
    };
  }
  if (dimension === "token") {
    return {
      key: `token:${log.token_id || token}`,
      label: token,
      sublabel: account,
      account,
      client,
      clientBrand,
    };
  }
  return {
    key: `client:${clientBrand !== "unknown" ? clientBrand : ua ? clientLabel : "unknown"}`,
    label: clientLabel,
    sublabel: account,
    account,
    client,
    clientBrand,
  };
}

function timeText(ts: number): string {
  if (!ts) return "—";
  return new Date(ts * 1000).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

function durationText(seconds: number): string {
  if (!seconds) return "—";
  return `${seconds < 10 ? seconds.toFixed(2) : seconds.toFixed(1)}s`;
}

const CONTEXT_CELLS = 400;
type ContextLook = "map" | "grid";
type ContextPart = "prompt" | "completion" | "free";
type ContextRect = {
  key: ContextPart;
  x: number;
  y: number;
  w: number;
  h: number;
};

// The usage log records tokens, not the vendor's context limit. Use the
// common limit for the model family, but never report less than what was
// actually used, so the map cannot claim a free area that is not real.
function contextWindowOf(model: string, used: number): number {
  const name = model.toLowerCase();
  let window = 128000;
  if (name.includes("claude")) window = 200000;
  else if (name.includes("gemini")) window = 1000000;
  else if (name.includes("kimi")) window = 262144;
  else if (name.includes("qwen")) window = 131072;
  else if (name.includes("deepseek")) window = 131072;
  else if (name.includes("gpt-5") || name.includes("gpt-4.1")) window = 128000;
  else if (name.includes("gpt-4o")) window = 128000;
  return Math.max(window, used);
}

// A small binary treemap: every tile's area is its share of the window, and
// the split alternates along the longer side, giving Magpie's block map look.
function contextTreemap(
  parts: { key: ContextPart; value: number }[],
  x: number,
  y: number,
  w: number,
  h: number,
): ContextRect[] {
  const visible = parts.filter((part) => part.value > 0);
  if (!visible.length) return [];
  if (visible.length === 1) {
    return [{ key: visible[0].key, x, y, w, h }];
  }
  const total = visible.reduce((sum, part) => sum + part.value, 0);
  let left = 0;
  let split = 1;
  for (let i = 1; i < visible.length; i++) {
    const next = left + visible[i - 1].value;
    if (next >= total / 2) {
      split = i;
      break;
    }
    left = next;
    split = i + 1;
  }
  const first = visible.slice(
    0,
    Math.min(visible.length - 1, Math.max(1, split)),
  );
  const second = visible.slice(first.length);
  const firstValue = first.reduce((sum, part) => sum + part.value, 0);
  const ratio = firstValue / total;
  if (w >= h) {
    const firstWidth = w * ratio;
    return [
      ...contextTreemap(first, x, y, firstWidth, h),
      ...contextTreemap(second, x + firstWidth, y, w - firstWidth, h),
    ];
  }
  const firstHeight = h * ratio;
  return [
    ...contextTreemap(first, x, y, w, firstHeight),
    ...contextTreemap(second, x, y + firstHeight, w, h - firstHeight),
  ];
}

function hueOf(id: string): string {
  let h = 0;
  for (const ch of String(id || "")) {
    h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  }
  return PALETTE[h % PALETTE.length];
}

function agentStyle(id: string): CSSProperties {
  return { "--agent": hueOf(id) } as CSSProperties;
}

// curve is a wire's S from (x0, y0) to (x3, y3), its bends at mx.
function curve(
  x0: number,
  y0: number,
  mx: number,
  x3: number,
  y3: number,
): string {
  let a = [x0, y0];
  let b = [mx, y0];
  let c = [mx, y3];
  const d = [x3, y3];
  const lerp = (p: number[], q: number[], t: number) => [
    p[0] + (q[0] - p[0]) * t,
    p[1] + (q[1] - p[1]) * t,
  ];
  let s = `M${x0} ${y0}`;
  for (let n = Math.min(64, Math.ceil(Math.abs(y3 - y0) / 1000)); n > 1; n--) {
    const t = 1 / n;
    const ab = lerp(a, b, t);
    const bc = lerp(b, c, t);
    const cd = lerp(c, d, t);
    const abc = lerp(ab, bc, t);
    const bcd = lerp(bc, cd, t);
    const m = lerp(abc, bcd, t);
    s += ` C${ab[0]} ${ab[1]} ${abc[0]} ${abc[1]} ${m[0]} ${m[1]}`;
    a = m;
    b = bcd;
    c = cd;
  }
  return `${s} C${b[0]} ${b[1]} ${c[0]} ${c[1]} ${x3} ${y3}`;
}

// ---- the exact path measuring and tip code from Magpie's routing client ----

const measured = new WeakMap<SVGPathElement, Measured>();

function measure(p: SVGPathElement): Measured | null {
  const d = p.isConnected && p.getAttribute("d");
  if (!d) return null;
  let m = measured.get(p);
  if (!m || m.d !== d) {
    m = { d, tips: [], pts: [] };
    measured.set(p, m);
  }
  return m;
}

function flat(d: string): FlatPath | null {
  const n = d.match(/[A-Za-z]|-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi) || [];
  const k: Record<string, number> = { M: 2, L: 2, Q: 4, C: 6 };
  const xs: number[] = [];
  const ys: number[] = [];
  const len: number[] = [];
  const to = (x: number, y: number) => {
    const j = xs.length - 1;
    len.push(j < 0 ? 0 : len[j] + Math.hypot(x - xs[j], y - ys[j]));
    xs.push(x);
    ys.push(y);
  };
  let c = "";
  for (let i = 0; i < n.length;) {
    if (/[A-Za-z]/.test(n[i])) {
      c = n[i++];
      continue;
    }
    if (!k[c] || (c === "M" && xs.length)) return null;
    const a = n.slice(i, (i += k[c])).map(Number);
    if (a.length < k[c] || a.some(isNaN)) return null;
    if (c === "M") {
      to(a[0], a[1]);
      c = "L";
      continue;
    }
    if (!xs.length) return null;
    const lastX = xs.at(-1);
    const lastY = ys.at(-1);
    if (lastX === undefined || lastY === undefined) return null;
    const P = [lastX, lastY, ...a];
    if (c === "L") {
      to(a[0], a[1]);
      continue;
    }
    let hull = 0;
    for (let j = 2; j < P.length; j += 2) {
      hull += Math.hypot(P[j] - P[j - 2], P[j + 1] - P[j - 1]);
    }
    const steps = Math.max(1, Math.ceil(hull / 2));
    for (let j = 1; j <= steps; j++) {
      const t = j / steps;
      const u = 1 - t;
      const w =
        c === "Q"
          ? [u * u, 2 * u * t, t * t]
          : [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t];
      let x = 0;
      let y = 0;
      w.forEach((wi, q) => {
        x += wi * P[2 * q];
        y += wi * P[2 * q + 1];
      });
      to(x, y);
    }
  }
  return xs.length > 1 && (len.at(-1) ?? 0) > 0 ? { xs, ys, len } : null;
}

const lengthOf = (p: SVGPathElement, m: Measured): number => {
  if (m.L === undefined) {
    if (m.flat === undefined) m.flat = flat(m.d);
    m.L = m.flat ? (m.flat.len.at(-1) ?? 0) : p.getTotalLength?.() || 0;
  }
  return m.L;
};

const pathLength = (p: SVGPathElement): number => {
  const m = measure(p);
  return m ? lengthOf(p, m) : 0;
};

const POINT_STEP = 8;

function pointAt(p: SVGPathElement, s: number): Point {
  const m = measure(p);
  if (!m || !lengthOf(p, m)) return p.getPointAtLength(s);
  s = Math.max(0, Math.min(m.L ?? 0, s));
  if (m.flat) {
    const { xs, ys, len } = m.flat;
    const u = s;
    let lo = 0;
    let hi = len.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (len[mid] <= u) lo = mid;
      else hi = mid;
    }
    const f = len[hi] > len[lo] ? (u - len[lo]) / (len[hi] - len[lo]) : 0;
    return {
      x: xs[lo] + (xs[hi] - xs[lo]) * f,
      y: ys[lo] + (ys[hi] - ys[lo]) * f,
    };
  }
  const k = Math.floor(s / POINT_STEP);
  const s0 = k * POINT_STEP;
  const s1 = Math.min(m.L ?? 0, s0 + POINT_STEP);
  const at = (i: number, si: number) => {
    const cached = m.pts[i];
    if (cached) return cached;
    const point = p.getPointAtLength(si);
    m.pts[i] = point;
    return point;
  };
  const a = at(k, s0);
  if (s === s0 || s1 <= s0) return a;
  const b = at(k + 1, s1);
  const f = (s - s0) / (s1 - s0);
  return { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f };
}

function wireEnds(d: string): Tip[] | null {
  const n = d.match(/[A-Za-z]|-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi) || [];
  const k: Record<string, number> = { M: 2, L: 2, Q: 4, C: 6 };
  const pts: number[][] = [];
  let c = "";
  for (let i = 0; i < n.length;) {
    if (/[A-Za-z]/.test(n[i])) {
      c = n[i++];
      continue;
    }
    if (!k[c] || (c === "M" && pts.length)) return null;
    const a = n.slice(i, (i += k[c])).map(Number);
    if (a.length < k[c] || a.some(isNaN)) return null;
    for (let j = 0; j < a.length; j += 2) pts.push([a[j], a[j + 1]]);
    if (c === "M") c = "L";
  }
  if (pts.length < 2) return null;
  const way = (from: number, step: number): Tip | null => {
    const [x, y] = pts[from];
    for (let j = from + step; j >= 0 && j < pts.length; j += step) {
      const tx = (pts[j][0] - x) * step;
      const ty = (pts[j][1] - y) * step;
      const h = Math.hypot(tx, ty);
      if (h > 1e-9) return { x, y, tx: tx / h, ty: ty / h };
    }
    return null;
  };
  const s = way(0, 1);
  const e = way(pts.length - 1, -1);
  return s && e ? [s, e] : null;
}

const tipAt = (
  p: SVGPathElement,
  atEnd?: boolean,
  back?: boolean,
): (() => Tip | null) => {
  return () => {
    const m = measure(p);
    if (!m) return null;
    const key = (atEnd ? 2 : 0) + (back ? 1 : 0);
    const cached = m.tips[key];
    if (cached) return cached;
    if (m.ends === undefined) m.ends = wireEnds(m.d);
    let a: Point;
    let tx: number;
    let ty: number;
    if (m.ends) {
      const e = m.ends[atEnd ? 1 : 0];
      if (!e) return null;
      a = e;
      tx = e.tx;
      ty = e.ty;
    } else {
      const L = lengthOf(p, m);
      if (!L) return null;
      a = p.getPointAtLength(atEnd ? L : 0);
      const b = p.getPointAtLength(atEnd ? Math.max(0, L - 2) : Math.min(L, 2));
      tx = atEnd ? a.x - b.x : b.x - a.x;
      ty = atEnd ? a.y - b.y : b.y - a.y;
    }
    if (back) {
      tx = -tx;
      ty = -ty;
    }
    const n = Math.hypot(tx, ty) || 1;
    const tip = { x: a.x, y: a.y, tx: tx / n, ty: ty / n };
    m.tips[key] = tip;
    return tip;
  };
};

function setAttr(el: Element, name: string, value: string) {
  if (el.getAttribute(name) !== value) el.setAttribute(name, value);
}

function forceClass(el: Element, name: string) {
  el.classList.remove(name);
  void (el as HTMLElement).offsetWidth;
  el.classList.add(name);
}

export function UsageLogsRouteExplorer(props: RouteExplorerProps) {
  const { t } = useTranslation();
  const { logs, total, viewAccess, loading, onSwitchToList } = props;
  const showProvider = viewAccess !== "self";
  const systemName = useSystemConfigStore((state) => state.config.systemName);
  const stageRef = useRef<HTMLDivElement>(null);
  const srcsRef = useRef<HTMLDivElement>(null);
  const hubRef = useRef<HTMLDivElement>(null);
  const wiresSvgRef = useRef<SVGSVGElement>(null);
  const skyRef = useRef<SVGSVGElement>(null);
  const capRef = useRef<HTMLParagraphElement>(null);
  const sourceRefs = useRef(new Map<string, HTMLElement>());
  const groupRefs = useRef(new Map<string, HTMLElement>());
  const modelRefs = useRef(new Map<string, HTMLElement>());
  const modelGroupRef = useRef(new Map<string, string>());
  const wireMapRef = useRef(new Map<string, SVGPathElement>());
  const [activeIndex, setActiveIndex] = useState(0);
  const [sourceDimension, setSourceDimension] = useState<SourceDimension>(
    () => {
      if (viewAccess === "self" || typeof window === "undefined") {
        return "client";
      }
      try {
        const stored = localStorage.getItem("usage-logs:route-source");
        return stored === "account" || stored === "token" || stored === "client"
          ? stored
          : "client";
      } catch {
        return "client";
      }
    },
  );
  const [showDetails, setShowDetails] = useState(false);
  const [reduceMotion, setReduceMotion] = useState(false);
  const genRef = useRef(0);
  const runRef = useRef(0);
  const rafRef = useRef(0);
  const tripsRef = useRef<
    {
      dot: SVGCircleElement;
      bird: SVGGElement | null;
      legs: Leg[];
      t0: number;
      ms: number;
      res: () => void;
      g: number;
    }[]
  >([]);
  const holdsRef = useRef(new Map<SVGCircleElement, Leg[]>());
  const hubBoxRef = useRef<Box | null>(null);
  const birdPose = useRef(
    new WeakMap<SVGGElement, { vx?: number; a?: number; flip?: boolean }>(),
  );
  const flightsRef = useRef<Flight[]>([]);
  const playedKeysRef = useRef(new Set<string>());

  const fallbackUser = t("User");
  const fallbackGroup = t("Default group");
  const fallbackModel = t("Unknown model");
  const fallbackToken = t("API Key");
  const fallbackUnknownClient = t("Unknown client");

  const requestLogs = useMemo(
    () =>
      logs
        .filter((log) => log.model_name?.trim())
        .sort((a, b) => b.created_at - a.created_at)
        .slice(0, ROUTE_LOG_LIMIT),
    [logs],
  );

  const routeData = useMemo(() => {
    const sourceMap = new Map<string, SourceNode>();
    const groupMap = new Map<string, GroupNode>();
    const modelMap = new Map<string, ModelNode>();
    const flights: Flight[] = [];

    for (const log of requestLogs) {
      const identity = identifySource(
        log,
        sourceDimension,
        fallbackUser,
        fallbackToken,
        fallbackUnknownClient,
      );
      const sourceKey = identity.key;
      const token =
        log.token_name?.trim() ||
        (log.token_id > 0
          ? `${fallbackToken} #${log.token_id}`
          : fallbackToken);
      const source = sourceMap.get(sourceKey);
      if (source) {
        source.count += 1;
        source.latest = Math.max(source.latest, log.created_at);
      } else {
        sourceMap.set(sourceKey, {
          key: sourceKey,
          label: identity.label,
          sublabel: identity.sublabel,
          count: 1,
          latest: log.created_at,
          clientBrand:
            sourceDimension === "client" ? identity.clientBrand : undefined,
        });
      }

      const groupKey = `group:${log.group?.trim() || fallbackGroup}`;
      const groupLabel = log.group?.trim() || fallbackGroup;
      const group = groupMap.get(groupKey);
      const failed = isFailureLog(log);
      if (group) {
        group.count += 1;
        if (failed) group.failure += 1;
        else group.success += 1;
      } else {
        groupMap.set(groupKey, {
          key: groupKey,
          label: groupLabel,
          count: 1,
          success: failed ? 0 : 1,
          failure: failed ? 1 : 0,
          models: [],
        });
      }

      const modelLabel = log.model_name?.trim() || fallbackModel;
      const modelKey = `${groupKey}:model:${modelLabel}`;
      const provider = showProvider ? providerOf(log) : "";
      const model = modelMap.get(modelKey);
      if (model) {
        model.count += 1;
        if (failed) model.failure += 1;
        else model.success += 1;
        if (provider && !model.providers.includes(provider)) {
          model.providers.push(provider);
        }
      } else {
        modelMap.set(modelKey, {
          key: modelKey,
          groupKey,
          label: modelLabel,
          providers: provider ? [provider] : [],
          success: failed ? 0 : 1,
          failure: failed ? 1 : 0,
          count: 1,
        });
      }

      const groupNode = groupMap.get(groupKey);
      const modelNode = modelMap.get(modelKey);
      if (groupNode && modelNode && !groupNode.models.includes(modelNode)) {
        groupNode.models.push(modelNode);
      }

      flights.push({
        key: `log:${log.id}`,
        logId: log.id,
        sourceKey,
        groupKey,
        modelKey,
        success: !failed,
        time: log.created_at,
        user: identity.label,
        sourceLabel: identity.label,
        account: identity.account,
        client: identity.client,
        clientBrand: identity.clientBrand,
        token,
        group: groupLabel,
        model: modelLabel,
        provider,
        requestId: log.request_id?.trim() || "",
        promptTokens: log.prompt_tokens || 0,
        completionTokens: log.completion_tokens || 0,
        useTime: log.use_time || 0,
        isStream: Boolean(log.is_stream),
      });
    }

    const allSources = [...sourceMap.values()].sort(
      (a, b) => b.count - a.count || b.latest - a.latest,
    );
    const sources = allSources.slice(0, MAX_SOURCE_NODES);
    const hiddenSources = allSources.slice(MAX_SOURCE_NODES);
    if (hiddenSources.length > 0) {
      sources.push({
        key: "source:others",
        label:
          sourceDimension === "account"
            ? t("Other users")
            : sourceDimension === "token"
              ? t("Other tokens")
              : t("Other clients"),
        sublabel: `${hiddenSources.length} ${t("more")}`,
        count: hiddenSources.reduce((sum, source) => sum + source.count, 0),
        latest: Math.max(...hiddenSources.map((source) => source.latest)),
      });
    }

    const visibleSourceKeys = new Set(sources.map((source) => source.key));
    const groups = [...groupMap.values()]
      .map((group) => ({
        ...group,
        models: [...group.models].sort(
          (a, b) => b.count - a.count || a.label.localeCompare(b.label),
        ),
      }))
      .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));

    for (const flight of flights) {
      if (!visibleSourceKeys.has(flight.sourceKey)) {
        flight.sourceKey = "source:others";
      }
    }

    return { sources, groups, flights };
  }, [
    requestLogs,
    fallbackGroup,
    fallbackModel,
    fallbackToken,
    fallbackUser,
    showProvider,
    sourceDimension,
    t,
  ]);

  const { sources, groups, flights } = routeData;
  flightsRef.current = flights;
  const flightSignature = flights.map((flight) => flight.key).join("|");
  const activeFlight = flights[activeIndex] ?? flights[0];
  const modelCount = groups.reduce(
    (sum, group) => sum + group.models.length,
    0,
  );
  const failureCount = flights.filter((flight) => !flight.success).length;
  const reroutedCount = useMemo(() => {
    const attempts = new Map<string, number>();
    for (const flight of flights) {
      if (!flight.requestId) continue;
      attempts.set(flight.requestId, (attempts.get(flight.requestId) || 0) + 1);
    }
    let extra = 0;
    for (const count of attempts.values()) extra += Math.max(0, count - 1);
    return extra;
  }, [flights]);
  const recentFlights = flights.slice(0, 8);
  const activeTokens =
    (activeFlight?.promptTokens || 0) + (activeFlight?.completionTokens || 0);
  const activeWindow = activeFlight
    ? contextWindowOf(activeFlight.model, activeTokens)
    : 0;
  const activeFree = Math.max(0, activeWindow - activeTokens);
  const [contextLook, setContextLook] = useState<ContextLook>(() => {
    try {
      return localStorage.getItem("magpie.ctxLook") === "grid" ? "grid" : "map";
    } catch {
      return "map";
    }
  });
  const changeContextLook = (next: ContextLook) => {
    setContextLook(next);
    try {
      localStorage.setItem("magpie.ctxLook", next);
    } catch {
      // Private/locked browsers may reject storage; the current view still works.
    }
  };
  const contextParts: { key: ContextPart; value: number }[] = [
    { key: "prompt", value: activeFlight?.promptTokens || 0 },
    { key: "completion", value: activeFlight?.completionTokens || 0 },
    { key: "free", value: activeFree },
  ];
  const contextRects = contextTreemap(contextParts, 0, 0, 1000, 120);
  const contextCells = Array.from({ length: CONTEXT_CELLS }, (_, index) => {
    if (!activeWindow) return "free" as ContextPart;
    const at = ((index + 0.5) / CONTEXT_CELLS) * activeWindow;
    if (at < (activeFlight?.promptTokens || 0)) return "prompt" as ContextPart;
    if (
      at <
      (activeFlight?.promptTokens || 0) + (activeFlight?.completionTokens || 0)
    ) {
      return "completion" as ContextPart;
    }
    return "free" as ContextPart;
  });

  useEffect(() => {
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    const onChange = () => setReduceMotion(query.matches);
    onChange();
    query.addEventListener("change", onChange);
    return () => query.removeEventListener("change", onChange);
  }, []);

  useEffect(() => {
    if (viewAccess === "self") {
      setSourceDimension("client");
      return;
    }
    try {
      localStorage.setItem("usage-logs:route-source", sourceDimension);
    } catch {
      // A locked-down browser may reject storage; the in-memory value still works.
    }
  }, [sourceDimension, viewAccess]);

  const shown = useCallback(() => {
    const stage = stageRef.current;
    if (!stage || document.hidden) return false;
    const rect = stage.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }, []);

  const pose = useCallback(
    (
      tr: {
        dot: SVGCircleElement;
        bird: SVGGElement | null;
        legs: Leg[];
      },
      e: number,
    ) => {
      for (const l of tr.legs) if (l.j) l.j();
      const lens = tr.legs.map((l) => pathLength(l.p));
      const total = lens.reduce((a, b) => a + b, 0);
      const point = (d0: number): Point => {
        d0 = Math.max(0, Math.min(total, d0));
        let i = 0;
        while (i < lens.length - 1 && (d0 > lens[i] || !lens[i])) {
          d0 -= lens[i];
          i++;
        }
        const l = tr.legs[i];
        return pointAt(l.p, l.rev ? lens[i] - d0 : d0);
      };
      if (!total) return;
      const edge = Math.min(6, total / 4);
      const d = edge + e * (total - 2 * edge);
      const pt = point(d);
      setAttr(tr.dot, "cx", String(pt.x));
      setAttr(tr.dot, "cy", String(pt.y));
      tr.dot.removeAttribute("visibility");
      const b = tr.bird;
      if (!b) return;
      const p0 = point(d - 3);
      const p1 = point(d + 3);
      let vx = p1.x - p0.x;
      let vy = p1.y - p0.y;
      const state = birdPose.current.get(b) || {};
      if (Math.abs(vx) + Math.abs(vy) < 0.01) {
        vx = state.vx ?? (tr.legs[0].rev ? -1 : 1);
        vy = 0;
      }
      state.vx = vx;
      const aim = Math.max(
        -24,
        Math.min(24, (Math.atan2(vy, Math.abs(vx)) * 180) / Math.PI),
      );
      state.a =
        state.a === undefined || state.flip !== vx < 0
          ? aim
          : state.a + (aim - state.a) * 0.12;
      state.flip = vx < 0;
      birdPose.current.set(b, state);
      b.setAttribute(
        "transform",
        `translate(${pt.x.toFixed(1)} ${pt.y.toFixed(1)}) scale(${state.flip ? -1 : 1} 1) rotate(${state.a.toFixed(1)})`,
      );
    },
    [],
  );

  const frameRef = useRef<(ts: number) => void>(() => {});
  const kick = useCallback(() => {
    if (rafRef.current || !shown()) return;
    rafRef.current = requestAnimationFrame((ts) => frameRef.current(ts));
  }, [shown]);

  const frame = useCallback(
    (ts: number) => {
      rafRef.current = 0;
      if (!shown()) {
        for (const tr of tripsRef.current) tr.res();
        tripsRef.current = [];
        return;
      }
      const now = tripsRef.current;
      tripsRef.current = [];
      for (const tr of now) {
        if (tr.g !== genRef.current) {
          tr.res();
          continue;
        }
        const k = tr.ms ? Math.min(1, Math.max(0, (ts - tr.t0) / tr.ms)) : 1;
        try {
          pose(tr, (1 - Math.cos(Math.PI * k)) / 2);
        } catch {
          tr.res();
          continue;
        }
        if (k >= 1) tr.res();
        else tripsRef.current.push(tr);
      }
      if (tripsRef.current.length) kick();
    },
    [kick, pose, shown],
  );
  frameRef.current = frame;

  const stopPlays = useCallback(() => {
    genRef.current += 1;
    for (const tr of tripsRef.current) tr.res();
    tripsRef.current = [];
    holdsRef.current.clear();
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = 0;
    }
    const sky = skyRef.current;
    if (sky) {
      for (const p of sky.querySelectorAll(".pkt, .rt-flier, .via")) {
        p.remove();
      }
    }
    for (const p of wireMapRef.current.values()) p.classList.remove("live");
  }, []);

  const fly = useCallback(
    (
      dot: SVGCircleElement,
      bird: SVGGElement | null,
      legs: Leg[],
      ms: number,
    ) =>
      new Promise<void>((resolve) => {
        if (!shown()) {
          resolve();
          return;
        }
        const tr = {
          dot,
          bird,
          legs,
          t0: performance.now(),
          ms: reduceMotion ? 0 : ms,
          res: resolve,
          g: genRef.current,
        };
        pose(tr, 0);
        tripsRef.current.push(tr);
        kick();
      }).finally(() => {
        for (const l of legs) if (l.j) l.p.remove();
      }),
    [kick, pose, reduceMotion, shown],
  );

  const bird = useCallback(
    (kind: "req" | "res") => {
      if (reduceMotion || !shown()) return null;
      const sky = skyRef.current;
      if (!sky) return null;
      const g = document.createElementNS(NS, "g");
      g.setAttribute("class", `rt-flier ${kind}`);
      g.innerHTML = MAGPIE_FLIER;
      sky.appendChild(g);
      return g;
    },
    [reduceMotion, shown],
  );

  const packet = useCallback(() => {
    const sky = skyRef.current;
    const dot = document.createElementNS(NS, "circle");
    dot.setAttribute("r", "4.5");
    dot.setAttribute("class", "pkt");
    dot.setAttribute("visibility", "hidden");
    sky?.appendChild(dot);
    return dot;
  }, []);

  const away = useCallback((b: SVGGElement | null) => {
    if (!b) return;
    b.classList.add("away");
    setTimeout(() => b.remove(), 450);
  }, []);

  const via = useCallback(
    (from: () => Tip | null, to: () => Tip | null): Leg => {
      const sky = skyRef.current;
      if (!sky) {
        const empty = document.createElementNS(NS, "path");
        return { p: empty };
      }
      const p = document.createElementNS(NS, "path");
      p.setAttribute("class", "via");
      sky.appendChild(p);
      let ax = Number.NaN;
      let ay = Number.NaN;
      let atx = Number.NaN;
      let aty = Number.NaN;
      let bx = Number.NaN;
      let by = Number.NaN;
      let btx = Number.NaN;
      let bty = Number.NaN;
      const j = () => {
        const a = from();
        const b = to();
        if (!a || !b) {
          p.removeAttribute("d");
          ax = Number.NaN;
          return;
        }
        if (
          a.x === ax &&
          a.y === ay &&
          a.tx === atx &&
          a.ty === aty &&
          b.x === bx &&
          b.y === by &&
          b.tx === btx &&
          b.ty === bty
        ) {
          return;
        }
        ax = a.x;
        ay = a.y;
        atx = a.tx;
        aty = a.ty;
        bx = b.x;
        by = b.y;
        btx = b.tx;
        bty = b.ty;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const dist = Math.hypot(dx, dy);
        let c1: number[];
        let c2: number[];
        if (dist < 4) {
          const h = hubBoxRef.current;
          const k = h ? Math.min(h.r - h.l, h.b - h.t) * 0.42 : 12;
          const m = k * 0.6;
          const nx = a.ty;
          const ny = -a.tx;
          c1 = [a.x + a.tx * k - nx * m, a.y + a.ty * k - ny * m];
          c2 = [b.x - b.tx * k + nx * m, b.y - b.ty * k + ny * m];
        } else {
          const h = hubBoxRef.current || { l: 0, t: 0, r: 0, b: 0 };
          const L = h.l;
          const T = h.t;
          const R = h.r;
          const B = h.b;
          const wide = R > L;
          const side = (q: Point) => {
            const e = [
              Math.abs(q.x - L),
              Math.abs(q.y - T),
              Math.abs(q.x - R),
              Math.abs(q.y - B),
            ];
            return e.indexOf(Math.min(...e));
          };
          const sa = side(a);
          const sb = side(b);
          if (wide && sa % 2 === 0 && sb % 2 === 0 && sa !== sb) {
            const cy = (8 * (T - 8) - a.y - b.y) / 6;
            c1 = [a.x, cy];
            c2 = [b.x, cy];
          } else if (wide && sa % 2 !== sb % 2) {
            const x = sa % 2 === 0 ? a.x : b.x;
            const y = sa % 2 === 1 ? a.y : b.y;
            c1 = [x, y];
            c2 = [x, y];
          } else {
            const k = dist * 0.38;
            const l = Math.min(16, dist * 0.12);
            const nx = dy / dist;
            const ny = -dx / dist;
            c1 = [a.x + a.tx * k + nx * l, a.y + a.ty * k + ny * l];
            c2 = [b.x - b.tx * k + nx * l, b.y - b.ty * k + ny * l];
          }
        }
        const d = `M${a.x} ${a.y} C${c1[0]} ${c1[1]} ${c2[0]} ${c2[1]} ${b.x} ${b.y}`;
        if (p.getAttribute("d") !== d) p.setAttribute("d", d);
      };
      j();
      return { p, j };
    },
    [],
  );

  const layout = useCallback(() => {
    const stage = stageRef.current;
    const wiresSvg = wiresSvgRef.current;
    if (!stage || !wiresSvg) return;
    const rect = stage.getBoundingClientRect();
    if (!rect.width) return;
    const boxes = new Map<Element, Box>();
    const b = (el: Element | null | undefined): Box | null => {
      if (!el) return null;
      const cached = boxes.get(el);
      if (cached) return cached;
      const x = el.getBoundingClientRect();
      const box: Box = {
        l: x.left - rect.left,
        r: x.right - rect.left,
        t: x.top - rect.top,
        b: x.bottom - rect.top,
        cx: (x.left + x.right) / 2 - rect.left,
        cy: (x.top + x.bottom) / 2 - rect.top,
      };
      boxes.set(el, box);
      return box;
    };
    const h = b(hubRef.current);
    if (!h) return;
    hubBoxRef.current = h;
    const srcs = b(srcsRef.current);
    const low = srcs ? srcs.b : h.b;
    const fromHub = (a: Box) => {
      if (a.l > h.r) {
        const mx = (h.r + a.l) / 2;
        return curve(h.r, h.cy, mx, a.l, a.cy);
      }
      const x = a.l - 12;
      const y = Math.max(h.b, low - 8);
      return `M${h.cx} ${h.b} L${h.cx} ${y} C${h.cx} ${y + 22} ${x} ${y + 2} ${x} ${y + 24} L${x} ${a.cy - 10} Q${x} ${a.cy} ${a.l} ${a.cy}`;
    };
    const fromSub = (s: Box, a: Box) => {
      const x = s.l + 9;
      return `M${s.l} ${s.cy} Q${x} ${s.cy} ${x} ${s.cy + 9} L${x} ${a.cy - 9} Q${x} ${a.cy} ${a.l} ${a.cy}`;
    };

    for (const [key, wire] of wireMapRef.current) {
      if (key.startsWith("source:")) {
        const node = sourceRefs.current.get(key.slice(7));
        const s = b(node);
        if (!s) {
          wire.removeAttribute("d");
          continue;
        }
        const d =
          h.l > s.r
            ? curve(s.r, s.cy, (s.r + h.l) / 2, h.l, h.cy)
            : `M${s.cx} ${s.b} L${h.cx} ${h.t}`;
        setAttr(wire, "d", d);
      } else if (key.startsWith("group:")) {
        const node = groupRefs.current.get(key.slice(6));
        const a = b(node);
        if (!a) wire.removeAttribute("d");
        else setAttr(wire, "d", fromHub(a));
      } else if (key.startsWith("model:")) {
        const modelKey = key.slice(6);
        const groupKey = modelGroupRef.current.get(modelKey);
        const node = modelRefs.current.get(modelKey);
        const s = groupKey ? b(groupRefs.current.get(groupKey)) : null;
        const a = b(node);
        if (!s || !a) wire.removeAttribute("d");
        else setAttr(wire, "d", fromSub(s, a));
      }
    }

    const box = `0 0 ${rect.width} ${rect.height}`;
    for (const svg of [wiresSvg, skyRef.current]) {
      if (svg && svg.getAttribute("viewBox") !== box) {
        svg.setAttribute("viewBox", box);
      }
    }
    for (const [dot, legs] of holdsRef.current) {
      pose({ dot, bird: null, legs }, 1);
    }
  }, [pose]);

  useLayoutEffect(() => {
    stopPlays();
    const wiresSvg = wiresSvgRef.current;
    const sky = skyRef.current;
    if (!wiresSvg || !sky) return;
    wiresSvg.replaceChildren();
    const map = new Map<string, SVGPathElement>();
    const add = (key: string) => {
      const p = document.createElementNS(NS, "path");
      wiresSvg.appendChild(p);
      map.set(key, p);
    };
    for (const source of sources) add(`source:${source.key}`);
    for (const group of groups) add(`group:${group.key}`);
    modelGroupRef.current.clear();
    for (const group of groups) {
      for (const model of group.models) {
        add(`model:${model.key}`);
        modelGroupRef.current.set(model.key, group.key);
      }
    }
    wireMapRef.current = map;
    const raf = requestAnimationFrame(() => layout());
    return () => cancelAnimationFrame(raf);
  }, [groups, layout, sources, stopPlays]);

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    let raf = 0;
    const bump = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => layout());
    };
    const observer = new ResizeObserver(bump);
    observer.observe(stage);
    window.addEventListener("resize", bump);
    bump();
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", bump);
      cancelAnimationFrame(raf);
    };
  }, [layout]);

  const markActive = useCallback(
    (flight: Flight, index: number) => {
      setActiveIndex(index);
      if (capRef.current) {
        capRef.current.textContent = `${timeText(flight.time)} · ${flight.user} → ${flight.group} → ${flight.model} · ${
          flight.success ? t("Success") : t("Failed")
        }`;
        forceClass(capRef.current, "in");
      }
      for (const el of sourceRefs.current.values()) {
        el.classList.remove("on", "tick");
      }
      for (const el of groupRefs.current.values()) el.classList.remove("on");
      for (const el of modelRefs.current.values()) el.classList.remove("on");
      const source = sourceRefs.current.get(flight.sourceKey);
      const group = groupRefs.current.get(flight.groupKey);
      const model = modelRefs.current.get(flight.modelKey);
      if (source) forceClass(source, "tick");
      if (group) group.classList.add("on");
      if (model) model.classList.add("on");
      if (hubRef.current) forceClass(hubRef.current, "tick");
      for (const p of wireMapRef.current.values()) p.classList.remove("live");
      const color = hueOf(flight.sourceKey);
      for (const key of [
        `source:${flight.sourceKey}`,
        `group:${flight.groupKey}`,
        `model:${flight.modelKey}`,
      ]) {
        const wire = wireMapRef.current.get(key);
        if (wire) {
          wire.classList.add("live");
          wire.style.setProperty("--agent", color);
        }
      }
    },
    [t],
  );

  const play = useCallback(
    async (flight: Flight, index: number, run: number) => {
      if (run !== runRef.current || reduceMotion) return;
      const sw = wireMapRef.current.get(`source:${flight.sourceKey}`);
      const gw = wireMapRef.current.get(`group:${flight.groupKey}`);
      const mw = wireMapRef.current.get(`model:${flight.modelKey}`);
      if (!sw || !gw || !mw) return;
      const dot = packet();
      const color = hueOf(flight.sourceKey);
      dot.style.setProperty("--agent", color);
      let carrier = bird("req");
      let back: SVGGElement | null = null;
      try {
        markActive(flight, index);
        await fly(dot, carrier, [{ p: sw }], 620);
        if (run !== runRef.current) return;
        const forward: Leg[] = [
          via(tipAt(sw, true), tipAt(gw, false)),
          { p: gw },
          via(tipAt(gw, true), tipAt(mw, false)),
          { p: mw },
        ];
        await fly(dot, carrier, forward, 1400);
        if (run !== runRef.current) return;
        away(carrier);
        carrier = null;
        dot.classList.add("held");
        holdsRef.current.set(dot, [{ p: gw }, { p: mw }]);
        await new Promise<void>((resolve) => setTimeout(resolve, 360));
        holdsRef.current.delete(dot);
        dot.classList.remove("held");
        if (run !== runRef.current) return;
        dot.classList.add("back");
        dot.setAttribute("r", "4");
        if (flight.success) {
          back = bird("res");
          await fly(
            dot,
            back,
            [
              { p: mw, rev: true },
              via(tipAt(mw, true, true), tipAt(gw, true, true)),
              { p: gw, rev: true },
              via(tipAt(gw, false, true), tipAt(sw, true, true)),
              { p: sw, rev: true },
            ],
            1400,
          );
        } else {
          dot.classList.add("err");
          back = bird("res");
          await fly(
            dot,
            back,
            [
              { p: mw, rev: true },
              via(tipAt(mw, true, true), tipAt(gw, true, true)),
              { p: gw, rev: true },
            ],
            900,
          );
        }
        away(back);
        back = null;
      } finally {
        away(carrier);
        away(back);
        holdsRef.current.delete(dot);
        dot.remove();
      }
    },
    [bird, fly, markActive, packet, reduceMotion, via, away],
  );

  const initializedRef = useRef(false);
  useEffect(() => {
    if (reduceMotion) {
      stopPlays();
      return;
    }
    const run = runRef.current + 1;
    runRef.current = run;
    const wait = (ms: number) =>
      new Promise<void>((resolve) => setTimeout(resolve, ms));
    const current = flightsRef.current;
    const seen = playedKeysRef.current;
    if (!initializedRef.current) {
      initializedRef.current = true;
      playedKeysRef.current = new Set(current.map((flight) => flight.key));
      return;
    }
    const fresh = current.filter((flight) => !seen.has(flight.key));
    playedKeysRef.current = new Set(current.map((flight) => flight.key));
    if (!fresh.length) return;

    const loop = async () => {
      // One bird for every request that arrived since the last poll. The
      // original route view never capped a wave at three; the stagger only
      // keeps the flock readable when a busy site returns a burst at once.
      await Promise.all(
        fresh.map((flight, offset) =>
          wait(offset * 140).then(() =>
            play(flight, current.indexOf(flight), run),
          ),
        ),
      );
    };
    void loop();
    return () => {
      runRef.current += 1;
      stopPlays();
    };
  }, [flightSignature, play, reduceMotion, stopPlays]);

  useEffect(
    () => () => {
      runRef.current += 1;
      stopPlays();
    },
    [stopPlays],
  );

  const scopeLabel = viewAccess === "self" ? t("Personal") : t("Site-wide");

  if (loading) {
    return (
      <div className="ulr-shell ulr-shell--loading">
        <div className="ulr-loading">{t("Loading route...")}</div>
      </div>
    );
  }

  if (!flights.length) {
    return (
      <div className="ulr-shell ulr-shell--empty">
        <div className="ulr-empty">
          <Waypoints className="size-8 opacity-40" />
          <h3>{t("No routable logs")}</h3>
          <p>
            {t("Route view needs at least one usage log with a model name.")}
          </p>
          <Button variant="outline" size="sm" onClick={onSwitchToList}>
            {t("Switch to list")}
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="ulr-shell">
      <div className="ulr-topbar">
        <div className="min-w-0">
          <h2 className="ulr-title">{t("Request route")}</h2>
        </div>
        <div className="ulr-topmeta">
          <Badge variant="secondary">{scopeLabel}</Badge>
          <span className="ulr-live" title={t("Updates automatically")}>
            <span className="ulr-live-dot" />
            {t("Live")}
          </span>
          <Badge variant="outline">
            {t("Total")} {total || requestLogs.length}
          </Badge>
          {showProvider ? (
            <Badge variant="outline">
              {new Set(flights.map((flight) => flight.provider)).size}{" "}
              {t("providers")}
            </Badge>
          ) : null}
        </div>
      </div>

      <div className="ulr-statline">
        <CommonLogsStats live variant="route" />
        <div className="ulr-statline-gap" />
        {showProvider ? (
          <div
            className="ulr-source-toggle"
            role="group"
            aria-label={t("Group by")}
          >
            <button
              type="button"
              className={cn(
                "ulr-source-btn",
                sourceDimension === "token" && "is-active",
              )}
              onClick={() => setSourceDimension("token")}
              aria-pressed={sourceDimension === "token"}
            >
              <KeyRound className="size-3.5" />
              {t("By token")}
            </button>
            <button
              type="button"
              className={cn(
                "ulr-source-btn",
                sourceDimension === "client" && "is-active",
              )}
              onClick={() => setSourceDimension("client")}
              aria-pressed={sourceDimension === "client"}
            >
              <ClientBrandIcon brand="unknown" size={14} />
              {t("By client")}
            </button>
            <button
              type="button"
              className={cn(
                "ulr-source-btn",
                sourceDimension === "account" && "is-active",
              )}
              onClick={() => setSourceDimension("account")}
              aria-pressed={sourceDimension === "account"}
            >
              <UserRound className="size-3.5" />
              {t("By account")}
            </button>
          </div>
        ) : null}
      </div>

      {activeFlight ? (
        <div className="ulr-flight-strip">
          <span className="ulr-flight-time">{timeText(activeFlight.time)}</span>
          <span className="ulr-flight-user">
            {sourceDimension === "account" ? (
              <UserRound className="size-3.5" />
            ) : sourceDimension === "token" ? (
              <KeyRound className="size-3.5" />
            ) : (
              <ClientBrandIcon brand={activeFlight.clientBrand} size={14} />
            )}
            {activeFlight.sourceLabel}
          </span>
          <ChevronRight className="size-3.5 opacity-50" />
          <span className="ulr-flight-model">
            <Layers3 className="size-3.5" />
            {activeFlight.group} / {activeFlight.model}
          </span>
          <span
            className={cn(
              "ulr-flight-status",
              activeFlight.success
                ? "ulr-flight-status--ok"
                : "ulr-flight-status--bad",
            )}
          >
            {activeFlight.success ? t("Success") : t("Failed")}
          </span>
          {showProvider && activeFlight.provider ? (
            <span className="ulr-flight-provider">
              <Server className="size-3.5" />
              {activeFlight.provider}
            </span>
          ) : null}
        </div>
      ) : null}

      <div className="rt">
        <div className="rt-top">
          <div className="rt-what">
            <b>{scopeLabel}</b> · {t("Request route")}
          </div>
        </div>

        <div ref={stageRef} className="rt-stage">
          <svg ref={wiresSvgRef} className="rt-wires" aria-hidden="true" />
          <svg className="rt-flows" aria-hidden="true" />

          <div
            ref={srcsRef}
            className={cn("rt-srcs", sources.length > 4 && "many")}
          >
            {sources.map((source) => (
              <div
                key={source.key}
                ref={(element) => {
                  if (element) sourceRefs.current.set(source.key, element);
                  else sourceRefs.current.delete(source.key);
                }}
                className="rt-node rt-src"
                style={agentStyle(source.key)}
              >
                <span className="rt-ic">
                  <span className="ic">
                    {sourceDimension === "account" ? (
                      <UserRound className="size-4" />
                    ) : sourceDimension === "token" ? (
                      <KeyRound className="size-4" />
                    ) : (
                      <ClientBrandIcon
                        brand={source.clientBrand ?? "unknown"}
                        size={18}
                      />
                    )}
                  </span>
                </span>
                <b>{source.label}</b>
                <small>
                  {source.sublabel} · {source.count} {t("requests")}
                </small>
              </div>
            ))}
          </div>

          <div ref={hubRef} className="rt-node rt-hub" aria-label={t("Relay")}>
            <span className="rt-bird" aria-hidden="true">
              <svg viewBox="0 0 44 44">
                <path
                  fill="currentColor"
                  fillRule="evenodd"
                  d={MAGPIE_HUB_BIRD_PATH}
                />
              </svg>
            </span>
            <b>{systemName}</b>
            <small>{t("Relay")}</small>
            <i>
              {groups.length} {t("Groups")}
            </i>
          </div>

          <ol className="rt-accts">
            {groups.map((group) => (
              <Fragment key={group.key}>
                <li
                  ref={(element) => {
                    if (element) groupRefs.current.set(group.key, element);
                    else groupRefs.current.delete(group.key);
                  }}
                  className="rt-group-row"
                >
                  <i className="dot" />
                  <b>
                    <span className="who">{group.label}</span>
                  </b>
                  <em>
                    {group.count} {t("requests")}
                  </em>
                </li>
                {group.models.map((model) => (
                  <li
                    key={model.key}
                    ref={(element) => {
                      if (element) modelRefs.current.set(model.key, element);
                      else modelRefs.current.delete(model.key);
                    }}
                    className="rt-sub"
                    style={
                      {
                        ...agentStyle(group.key),
                        "--depth": 1,
                      } as CSSProperties
                    }
                  >
                    <i className="dot" />
                    <b>
                      <code className="mdl">{model.label}</code>
                      {showProvider && model.providers.length ? (
                        <span>{model.providers.join(" · ")}</span>
                      ) : null}
                    </b>
                    <em>
                      {model.count} {t("requests")}
                    </em>
                  </li>
                ))}
              </Fragment>
            ))}
          </ol>

          <svg ref={skyRef} className="rt-sky" aria-hidden="true" />
        </div>

        <div className="rt-foot">
          <p ref={capRef} className="rt-cap" />
          <div className="rt-stats">
            <span>
              <b>{flights.length}</b>
              <span>{t("Recent requests")}</span>
            </span>
            <span>
              <b>{reroutedCount}</b>
              <span>{t("Rerouted")}</span>
            </span>
            <span
              className="rt-errs"
              role={failureCount ? "button" : undefined}
              tabIndex={failureCount ? 0 : undefined}
              aria-disabled={failureCount ? "false" : "true"}
              onClick={() => {
                const index = flights.findIndex((flight) => !flight.success);
                if (index >= 0) setActiveIndex(index);
              }}
              onKeyDown={(event) => {
                if (event.key !== "Enter" && event.key !== " ") return;
                event.preventDefault();
                const index = flights.findIndex((flight) => !flight.success);
                if (index >= 0) setActiveIndex(index);
              }}
            >
              <b>{failureCount}</b>
              <span>{t("Errors your agent saw")}</span>
            </span>
            <span>
              <b>{groups.length}</b>
              <span>{t("Groups")}</span>
            </span>
            <span>
              <b>{modelCount}</b>
              <span>{t("Models")}</span>
            </span>
          </div>
        </div>

        <div className="rt-log">
          <div className="rt-log-head">
            <span>{t("How the latest request was routed")}</span>
            <span className="grow" />
            <button
              type="button"
              className="rt-log-btn"
              onClick={onSwitchToList}
            >
              {t("View usage")}
            </button>
            <button
              type="button"
              className="rt-log-btn"
              aria-expanded={showDetails}
              onClick={() => setShowDetails((value) => !value)}
            >
              {showDetails ? t("Hide details") : t("Request details")}
              <ChevronDown
                className={cn("size-3.5", showDetails && "rotate-180")}
              />
            </button>
          </div>
          {activeFlight ? (
            <>
              <ol className="rt-steps">
                <li className="why">
                  {sourceDimension === "account"
                    ? t("{{account}} asked for {{model}}.", {
                        account: activeFlight.account,
                        model: activeFlight.model,
                      })
                    : t("{{client}} asked for {{model}}.", {
                        client: activeFlight.sourceLabel,
                        model: activeFlight.model,
                      })}
                </li>
                <li>
                  {t(
                    "Relay accepted the request and resolved group {{group}}.",
                    {
                      group: activeFlight.group,
                    },
                  )}
                </li>
                <li>
                  {t("Group {{group}} selected model {{model}}.", {
                    group: activeFlight.group,
                    model: activeFlight.model,
                  })}
                </li>
                <li className={activeFlight.success ? "ok" : "bad"}>
                  {activeFlight.success
                    ? t("{{model}} answered in {{seconds}}s.", {
                        model: activeFlight.model,
                        seconds: durationText(activeFlight.useTime).replace(
                          "s",
                          "",
                        ),
                      })
                    : t("{{model}} failed after {{seconds}}s.", {
                        model: activeFlight.model,
                        seconds: durationText(activeFlight.useTime).replace(
                          "s",
                          "",
                        ),
                      })}
                </li>
              </ol>
              {showDetails ? (
                <div className="rt-bodies">
                  <dl className="rt-detail-grid">
                    <dt>{t("Client")}</dt>
                    <dd>{activeFlight.client}</dd>
                    <dt>{t("Account")}</dt>
                    <dd>{activeFlight.account}</dd>
                    <dt>{t("Group")}</dt>
                    <dd>{activeFlight.group}</dd>
                    <dt>{t("Model")}</dt>
                    <dd>{activeFlight.model}</dd>
                    {showProvider ? (
                      <>
                        <dt>{t("Provider")}</dt>
                        <dd>{activeFlight.provider}</dd>
                      </>
                    ) : null}
                    <dt>{t("Duration")}</dt>
                    <dd>{durationText(activeFlight.useTime)}</dd>
                    <dt>{t("Stream")}</dt>
                    <dd>{activeFlight.isStream ? t("Yes") : t("No")}</dd>
                    <dt>{t("Request ID")}</dt>
                    <dd className="rt-mono">{activeFlight.requestId || "—"}</dd>
                  </dl>
                </div>
              ) : null}
              <div className="rt-ctx">
                <div className="rt-ctx-head">
                  <span>{t("Context window")}</span>
                  <b>
                    {activeTokens.toLocaleString()}
                    <small> / ≈ {activeWindow.toLocaleString()}</small>
                  </b>
                  <span className="grow" />
                  <div
                    className="rt-ctx-look"
                    role="group"
                    aria-label={t("Context window")}
                  >
                    <button
                      type="button"
                      className={cn(
                        "rt-ctx-look-btn",
                        contextLook === "map" && "is-active",
                      )}
                      aria-pressed={contextLook === "map"}
                      onClick={() => changeContextLook("map")}
                    >
                      {t("Context map")}
                    </button>
                    <button
                      type="button"
                      className={cn(
                        "rt-ctx-look-btn",
                        contextLook === "grid" && "is-active",
                      )}
                      aria-pressed={contextLook === "grid"}
                      onClick={() => changeContextLook("grid")}
                    >
                      {t("Block grid")}
                    </button>
                  </div>
                </div>
                {contextLook === "map" ? (
                  <svg
                    className="rt-ctx-map"
                    viewBox="0 0 1000 120"
                    preserveAspectRatio="none"
                    role="img"
                    aria-label={`${t("Context window")}: ${activeTokens.toLocaleString()}`}
                  >
                    {contextRects.map((rect) => (
                      <rect
                        key={rect.key}
                        x={rect.x + 2}
                        y={rect.y + 2}
                        width={Math.max(0, rect.w - 4)}
                        height={Math.max(0, rect.h - 4)}
                        rx="5"
                        className={`rt-ctx-fill rt-ctx-fill--${rect.key}`}
                      />
                    ))}
                  </svg>
                ) : (
                  <div
                    className="rt-ctx-waffle"
                    role="img"
                    aria-label={`${t("Context window")}: ${activeTokens.toLocaleString()}`}
                  >
                    {contextCells.map((part, index) => (
                      <i
                        key={index}
                        className={`rt-ctx-cell rt-ctx-cell--${part}`}
                      />
                    ))}
                  </div>
                )}
                <div className="rt-ctx-legend">
                  {contextParts
                    .filter((part) => part.value > 0)
                    .map((part) => (
                      <span key={part.key}>
                        <i className={`rt-ctx-dot rt-ctx-dot--${part.key}`} />
                        {part.key === "prompt"
                          ? t("Prompt")
                          : part.key === "completion"
                            ? t("Completion")
                            : t("Free space")}{" "}
                        · {part.value.toLocaleString()}
                      </span>
                    ))}
                </div>
              </div>
            </>
          ) : null}
        </div>
      </div>

      <div className="rt-more">
        <div className="rt-req-head">
          <b>{t("Recent requests")}</b>
          <span className="grow" />
          <span>
            {recentFlights.length} / {flights.length} {t("requests")}
          </span>
        </div>
        <div className="rt-reqs">
          {recentFlights.map((flight) => {
            const index = flights.findIndex((item) => item.key === flight.key);
            return (
              <button
                key={flight.key}
                type="button"
                className={cn(
                  "rt-req",
                  !flight.success && "bad",
                  index === activeIndex && "on",
                )}
                aria-pressed={index === activeIndex}
                onClick={() => setActiveIndex(index)}
              >
                <span className="at">{timeText(flight.time)}</span>
                <span className="asked">
                  <i
                    className="ag"
                    style={{ background: hueOf(flight.sourceKey) }}
                  />
                  <span className="m">{flight.sourceLabel}</span>
                </span>
                <span className="to">
                  <span className="said">
                    <span className="who">{flight.group}</span>
                    <span className="mdl">{flight.model}</span>
                  </span>
                  <i />
                </span>
                <span className="meta">
                  <span className="rt-metric">
                    <span className="k">{t("Duration")}</span>
                    <span className="v">{durationText(flight.useTime)}</span>
                  </span>
                  <span className="rt-metric">
                    <span className="k">{t("Tokens")}</span>
                    <span className="v">
                      {(
                        flight.promptTokens + flight.completionTokens
                      ).toLocaleString()}
                    </span>
                  </span>
                </span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="ulr-legend">
        <span>
          <span className="ulr-legend-dot ulr-legend-dot--ok" />
          {t("Success")}
        </span>
        <span>
          <span className="ulr-legend-dot ulr-legend-dot--bad" />
          {t("Failed")}
        </span>
      </div>
    </div>
  );
}
