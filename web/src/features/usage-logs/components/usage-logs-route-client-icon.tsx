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
import ClaudeCode from "@lobehub/icons/es/ClaudeCode";
import Cline from "@lobehub/icons/es/Cline";
import CodeBuddy from "@lobehub/icons/es/CodeBuddy";
import Codex from "@lobehub/icons/es/Codex";
import Cursor from "@lobehub/icons/es/Cursor";
import GeminiCLI from "@lobehub/icons/es/GeminiCLI";
import GithubCopilot from "@lobehub/icons/es/GithubCopilot";
import Kimi from "@lobehub/icons/es/Kimi";
import Kiro from "@lobehub/icons/es/Kiro";
import OpenCode from "@lobehub/icons/es/OpenCode";
import OpenAI from "@lobehub/icons/es/OpenAI";
import Qoder from "@lobehub/icons/es/Qoder";
import RooCode from "@lobehub/icons/es/RooCode";
import Trae from "@lobehub/icons/es/Trae";
import Windsurf from "@lobehub/icons/es/Windsurf";

function GlyphIcon(props: {
  kind: "code" | "device" | "terminal";
  size: number;
  className?: string;
}) {
  const common = {
    "aria-hidden": "true" as const,
    className: props.className,
    width: props.size,
    height: props.size,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 2,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
  };
  if (props.kind === "device") {
    return (
      <svg {...common}>
        <rect x="2" y="3" width="20" height="14" rx="2" />
        <path d="M8 21h8M12 17v4" />
      </svg>
    );
  }
  if (props.kind === "terminal") {
    return (
      <svg {...common}>
        <path d="m4 17 6-6-6-6M12 19h8" />
      </svg>
    );
  }
  return (
    <svg {...common}>
      <path d="m16 18 6-6-6-6M8 6l-6 6 6 6" />
    </svg>
  );
}

export type ClientBrand =
  | "claude-code"
  | "workbuddy"
  | "cursor"
  | "codex"
  | "chatgpt"
  | "gemini"
  | "copilot"
  | "qoder"
  | "kiro"
  | "windsurf"
  | "cline"
  | "roo"
  | "trae"
  | "opencode"
  | "kimi"
  | "vscode"
  | "warp"
  | "zed"
  | "unknown";

// These are the clients Magpie knows by name. The UA is matched before the
// generic browser/HTTP-library families, so an agent calling through a
// browser-like runtime still keeps its own name and mark.
export function clientBrandFromUserAgent(ua: string): ClientBrand {
  const value = ua.trim().toLowerCase();
  if (!value) return "unknown";
  if (value.includes("claude")) return "claude-code";
  if (value.includes("workbuddy") || value.includes("codebuddy")) {
    return "workbuddy";
  }
  if (value.includes("cursor")) return "cursor";
  if (value.includes("codex")) return "codex";
  if (value.includes("chatgpt")) return "chatgpt";
  if (value.includes("gemini")) return "gemini";
  if (value.includes("copilot")) return "copilot";
  if (value.includes("qoder")) return "qoder";
  if (value.includes("kiro")) return "kiro";
  if (value.includes("windsurf") || value.includes("codeium"))
    return "windsurf";
  if (value.includes("cline")) return "cline";
  if (value.includes("roo")) return "roo";
  if (value.includes("trae")) return "trae";
  if (value.includes("opencode")) return "opencode";
  if (value.includes("kimi")) return "kimi";
  if (value.includes("vscode") || value.includes("visual studio code")) {
    return "vscode";
  }
  if (value.includes("warp")) return "warp";
  if (value.includes("zed")) return "zed";
  if (value.includes("openai")) return "chatgpt";
  return "unknown";
}

export function clientBrandLabel(brand: ClientBrand): string {
  switch (brand) {
    case "claude-code":
      return "Claude Code";
    case "workbuddy":
      return "WorkBuddy";
    case "cursor":
      return "Cursor";
    case "codex":
      return "Codex";
    case "chatgpt":
      return "ChatGPT";
    case "gemini":
      return "Gemini CLI";
    case "copilot":
      return "GitHub Copilot";
    case "qoder":
      return "Qoder";
    case "kiro":
      return "Kiro";
    case "windsurf":
      return "Windsurf";
    case "cline":
      return "Cline";
    case "roo":
      return "Roo Code";
    case "trae":
      return "Trae";
    case "opencode":
      return "OpenCode";
    case "kimi":
      return "Kimi CLI";
    case "vscode":
      return "VS Code";
    case "warp":
      return "Warp";
    case "zed":
      return "Zed";
    default:
      return "";
  }
}

// Client labels are derived from the request's own User-Agent. The grouping
// key uses the normalized family so version/OS noise does not split one client
// into many source cards; the full UA stays available in Request details.
export function clientLabelFromUserAgent(ua: string, fallback: string): string {
  const value = ua.trim();
  if (!value) return fallback;
  const brand = clientBrandFromUserAgent(value);
  if (brand !== "unknown") return clientBrandLabel(brand);
  const lower = value.toLowerCase();
  if (lower.includes("postman")) return "Postman";
  if (lower.includes("insomnia")) return "Insomnia";
  if (lower.includes("python")) return "Python";
  if (lower.includes("curl")) return "curl";
  if (lower.includes("go-http-client")) return "Go";
  if (lower.includes("okhttp")) return "OkHttp";
  if (lower.includes("axios")) return "Axios";
  if (lower.includes("node") || lower.includes("undici")) return "Node.js";
  if (lower.includes("dart")) return "Dart";
  if (lower.includes("java")) return "Java";
  if (lower.includes("mozilla")) {
    const browser = lower.includes("edg/")
      ? "Edge"
      : lower.includes("chrome/")
        ? "Chrome"
        : lower.includes("firefox/")
          ? "Firefox"
          : lower.includes("safari/")
            ? "Safari"
            : "Browser";
    const os =
      lower.includes("iphone") || lower.includes("ipad")
        ? "iOS"
        : lower.includes("android")
          ? "Android"
          : lower.includes("mac os")
            ? "macOS"
            : lower.includes("windows")
              ? "Windows"
              : lower.includes("linux")
                ? "Linux"
                : "";
    return os ? `${browser} · ${os}` : browser;
  }
  const first = value.split(/[\s()]/)[0]?.replace(/[;,]/g, "");
  return (first || value).slice(0, 48);
}

export function ClientBrandIcon(props: {
  brand: ClientBrand;
  size?: number;
  className?: string;
}) {
  const size = props.size ?? 20;
  const cls = props.className;
  switch (props.brand) {
    case "claude-code":
      return (
        <ClaudeCode
          aria-hidden="true"
          className={cls}
          size={size}
          style={{ color: "#D97757" }}
        />
      );
    case "workbuddy":
      return (
        <CodeBuddy
          aria-hidden="true"
          className={cls}
          size={size}
          style={{ color: "#2F6BFF" }}
        />
      );
    case "cursor":
      return (
        <Cursor
          aria-hidden="true"
          className={cls}
          size={size}
          style={{ color: "var(--foreground)" }}
        />
      );
    case "codex":
      return (
        <Codex
          aria-hidden="true"
          className={cls}
          size={size}
          style={{ color: "#10A37F" }}
        />
      );
    case "chatgpt":
      return (
        <OpenAI
          aria-hidden="true"
          className={cls}
          size={size}
          style={{ color: "#10A37F" }}
        />
      );
    case "gemini":
      return (
        <GeminiCLI
          aria-hidden="true"
          className={cls}
          size={size}
          style={{ color: "#4285F4" }}
        />
      );
    case "copilot":
      return (
        <GithubCopilot
          aria-hidden="true"
          className={cls}
          size={size}
          style={{ color: "#8957E5" }}
        />
      );
    case "qoder":
      return (
        <Qoder
          aria-hidden="true"
          className={cls}
          size={size}
          style={{ color: "#5B6CFF" }}
        />
      );
    case "kiro":
      return (
        <Kiro
          aria-hidden="true"
          className={cls}
          size={size}
          style={{ color: "#FF6A3D" }}
        />
      );
    case "windsurf":
      return (
        <Windsurf
          aria-hidden="true"
          className={cls}
          size={size}
          style={{ color: "#00B3A4" }}
        />
      );
    case "cline":
      return (
        <Cline
          aria-hidden="true"
          className={cls}
          size={size}
          style={{ color: "#00A67E" }}
        />
      );
    case "roo":
      return (
        <RooCode
          aria-hidden="true"
          className={cls}
          size={size}
          style={{ color: "#7B61FF" }}
        />
      );
    case "trae":
      return (
        <Trae
          aria-hidden="true"
          className={cls}
          size={size}
          style={{ color: "var(--foreground)" }}
        />
      );
    case "opencode":
      return (
        <OpenCode
          aria-hidden="true"
          className={cls}
          size={size}
          style={{ color: "#F97316" }}
        />
      );
    case "kimi":
      return (
        <Kimi
          aria-hidden="true"
          className={cls}
          size={size}
          style={{ color: "var(--foreground)" }}
        />
      );
    case "vscode":
      return <GlyphIcon kind="code" size={size} className={cls} />;
    case "warp":
    case "zed":
      return <GlyphIcon kind="terminal" size={size} className={cls} />;
    default:
      return <GlyphIcon kind="terminal" size={size} className={cls} />;
  }
}
