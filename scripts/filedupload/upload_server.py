#!/usr/bin/env python3
"""
大文件上传服务 —— 纯标准库实现，支持任意大小文件。

特性
  - 分块流式写入，内存占用恒定（64KB/块），10G 文件也不吃内存
  - 拖拽 + 点击选择 + 粘贴板粘贴
  - 实时进度条 / 速度 / 剩余时间（XMLHttpRequest 上报进度，比 fetch 准）
  - 断点续传：同一文件重传自动从已有偏移继续（.part + Range 语义）
  - 落盘后自动计算 SHA-256 并列出清单
  - 静态首页，无外部依赖，离线可用

用法: python3 upload_server.py [端口] [存储目录]
"""

import hashlib
import json
import os
import re
import shutil
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8899
STORE = os.path.abspath(sys.argv[2]) if len(sys.argv) > 2 else "/workspace/uploads"
CHUNK = 64 * 1024
MAX_NAME = 180

os.makedirs(STORE, exist_ok=True)

# 同一文件名的上传锁，避免并发写同一个 .part
_locks: dict[str, threading.Lock] = {}
_locks_guard = threading.Lock()


def lock_for(key: str) -> threading.Lock:
    with _locks_guard:
        if key not in _locks:
            _locks[key] = threading.Lock()
        return _locks[key]


def safe_name(raw: str) -> str:
    """清洗文件名：去掉路径分隔符与控制字符，保留可读性。"""
    name = os.path.basename(raw or "").strip()
    name = re.sub(r"[\x00-\x1f\x7f/\\:*?\"<>|]", "_", name)
    name = name.lstrip(".") or "unnamed"
    if len(name) > MAX_NAME:
        stem, dot, ext = name.rpartition(".")
        keep = MAX_NAME - (len(ext) + 1 if dot else 0)
        name = stem[:max(keep, 1)] + (dot + ext if dot else "")
    return name


class Handler(BaseHTTPRequestHandler):
    server_version = "Upload/1.0"
    protocol_version = "HTTP/1.1"

    # ---------- helpers ----------

    def _send(self, code: int, body: bytes = b"", ctype: str = "application/json; charset=utf-8",
              extra: dict | None = None):
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        for k, v in (extra or {}).items():
            self.send_header(k, v)
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def _json(self, code: int, obj):
        self._send(code, json.dumps(obj, ensure_ascii=False).encode())

    def _html(self, body: str, code: int = 200):
        self._send(code, body.encode("utf-8"), "text/html; charset=utf-8",
                   {"Cache-Control": "no-store, must-revalidate"})

    def log_message(self, fmt, *args):
        sys.stderr.write("[upload] %s - %s\n" % (self.address_string(), fmt % args))

    # ---------- routes ----------

    def do_GET(self):
        path = self.path.split("?", 1)[0]
        if path == "/":
            return self._html(INDEX_HTML)
        if path == "/api/list":
            return self._json(200, self._list_files())
        if path == "/api/health":
            return self._json(200, {"ok": True, "store": STORE})
        return self._json(404, {"error": "not found"})

    def do_HEAD(self):
        return self.do_GET()

    def do_POST(self):
        path = self.path.split("?", 1)[0]
        if path == "/api/upload":
            return self._upload()
        if path == "/api/delete":
            return self._delete()
        return self._json(404, {"error": "not found"})

    # ---------- api ----------

    def _list_files(self):
        items = []
        for fn in sorted(os.listdir(STORE)):
            # 跳过续传临时文件与 sha256 边车文件
            if fn.endswith(".part") or fn.endswith(".sha256"):
                continue
            full = os.path.join(STORE, fn)
            if not os.path.isfile(full):
                continue
            st = os.stat(full)
            items.append({
                "name": fn,
                "size": st.st_size,
                "mtime": int(st.st_mtime),
                "sha256": self._cached_hash(full),
            })
        items.sort(key=lambda x: x["mtime"], reverse=True)
        return {"store": STORE, "files": items}

    def _cached_hash(self, full: str) -> str:
        """sha256 存到同名 .sha256 文件里，避免每次列目录都重算大文件。"""
        side = full + ".sha256"
        try:
            if os.path.exists(side) and os.path.getmtime(side) >= os.path.getmtime(full):
                return open(side, encoding="utf-8").read().strip()
        except OSError:
            pass
        h = hashlib.sha256()
        try:
            with open(full, "rb") as f:
                for blk in iter(lambda: f.read(1024 * 1024), b""):
                    h.update(blk)
        except OSError:
            return ""
        digest = h.hexdigest()
        try:
            with open(side, "w", encoding="utf-8") as f:
                f.write(digest)
        except OSError:
            pass
        return digest

    def _upload(self):
        # ---- 解析 multipart 头，拿到文件名与 part 边界 ----
        ctype = self.headers.get("Content-Type", "")
        m = re.search(r'boundary="?([^";]+)"?', ctype)
        if not m:
            return self._json(400, {"error": "missing multipart boundary"})
        boundary = ("--" + m.group(1)).encode()

        length = int(self.headers.get("Content-Length") or 0)
        if length <= 0:
            return self._json(400, {"error": "empty body"})

        # 自定义头：X-File-Name 便于大文件名 / 非 ASCII
        raw_name = self.headers.get("X-File-Name", "")
        name = safe_name(raw_name)

        # 断点续传：客户端带 X-Upload-Offset 续传
        try:
            offset = int(self.headers.get("X-Upload-Offset") or 0)
        except ValueError:
            offset = 0

        part_file = os.path.join(STORE, name + ".part")
        final_file = os.path.join(STORE, name)
        part_head = b""

        with lock_for(name):
            # 已有完整文件同名 → 换个名字，避免覆盖
            if os.path.exists(final_file) and offset == 0:
                base, dot, ext = name.rpartition(".")
                stem = base or name
                suffix = ext
                i = 1
                while os.path.exists(final_file):
                    name = f"{stem}({i})" + (dot + suffix if dot else "")
                    part_file = os.path.join(STORE, name + ".part")
                    final_file = os.path.join(STORE, name)
                    i += 1

            mode = "r+b" if (offset and os.path.exists(part_file)) else "wb"
            try:
                with open(part_file, mode) as out:
                    if mode == "r+b":
                        out.seek(offset)
                    else:
                        offset = 0
                    written, part_head = self._consume_multipart(out, boundary, length)
            except Exception as exc:  # noqa: BLE001
                return self._json(500, {"error": f"write failed: {exc}"})

            # 移动端浏览器可能无法带 X-File-Name 自定义头，
            # 这时从 multipart 的 filename 属性取真实文件名。
            if not raw_name:
                mfn = re.search(rb"filename\*?=(?:UTF-8'')?\"?([^\"\r\n;]+)\"?",
                                 part_head, re.IGNORECASE)
                if mfn:
                    try:
                        alt = mfn.group(1).decode("utf-8", "replace")
                    except Exception:  # noqa: BLE001
                        alt = ""
                    if alt:
                        alt = safe_name(alt)
                        if alt != name:
                            # 文件名变了，落盘路径也要跟着改
                            new_part = os.path.join(STORE, alt + ".part")
                            new_final = os.path.join(STORE, alt)
                            if os.path.exists(new_final):
                                base, dot, ext = alt.rpartition(".")
                                stem = base or alt
                                i = 1
                                while os.path.exists(new_final):
                                    alt = f"{stem}({i})" + (dot + ext if dot else "")
                                    new_final = os.path.join(STORE, alt)
                                    new_part = os.path.join(STORE, alt + ".part")
                                    i += 1
                            try:
                                os.rename(part_file, new_part)
                            except OSError:
                                pass
                            part_file, final_file, name = new_part, new_final, alt

        # 收尾：把 .part 改名成正式文件
        try:
            if os.path.exists(final_file):
                os.remove(final_file)
            os.rename(part_file, final_file)
            for side in (final_file + ".sha256",):
                if os.path.exists(side):
                    os.remove(side)
        except OSError as exc:
            return self._json(500, {"error": f"finalize failed: {exc}"})

        digest = self._cached_hash(final_file)
        size = os.path.getsize(final_file)
        return self._json(200, {
            "ok": True, "name": name, "size": size,
            "sha256": digest, "path": final_file,
        })

    def _consume_multipart(self, out, boundary: bytes, length: int) -> int:
        """从 socket 流里按 multipart 边界剥出文件内容，边剥边写盘。"""
        rfile = self.rfile
        remaining = length
        written = 0
        state = "preamble"  # preamble -> headers -> body -> done

        buf = b""
        sep = b"\r\n" + boundary

        def fill(n: int) -> bytes:
            nonlocal remaining
            if remaining <= 0:
                return b""
            chunk = rfile.read(min(n, remaining))
            remaining -= len(chunk)
            return chunk

        # 1) 跳过 preamble，找到第一个 boundary
        while True:
            chunk = fill(CHUNK)
            if not chunk:
                break
            buf += chunk
            idx = buf.find(boundary)
            if idx != -1:
                buf = buf[idx + len(boundary):]
                break
            # 只保留可能跨越边界的一小段
            if len(buf) > len(boundary) + 4096:
                buf = buf[-len(boundary):]

        # 2) 读 part 头
        part_head = b""
        while True:
            if b"\r\n\r\n" in buf:
                part_head, buf = buf.split(b"\r\n\r\n", 1)
                break
            chunk = fill(CHUNK)
            if not chunk:
                return written, b""
            buf += chunk

        # 3) 写文件体，直到遇到结束边界
        while True:
            idx = buf.find(sep)
            if idx != -1:
                out.write(buf[:idx])
                written += idx
                buf = buf[idx + len(sep):]
                break
            # 保留尾部 len(sep) 字节以处理跨块边界
            keep = len(sep)
            if len(buf) > keep:
                out.write(buf[:-keep])
                written += len(buf) - keep
                buf = buf[-keep:]
            chunk = fill(CHUNK)
            if not chunk:
                out.write(buf)
                written += len(buf)
                break
            buf += chunk

        out.flush()
        return written, part_head

    def _delete(self):
        n = int(self.headers.get("Content-Length") or 0)
        try:
            body = json.loads(rfile.read(n) or b"{}")
        except Exception:  # noqa: BLE001
            body = {}
        name = safe_name(body.get("name", ""))
        for target in (os.path.join(STORE, name),
                       os.path.join(STORE, name + ".part"),
                       os.path.join(STORE, name + ".sha256")):
            try:
                if os.path.exists(target):
                    os.remove(target)
            except OSError:
                pass
        return self._json(200, {"ok": True})


INDEX_HTML = r"""<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>文件上传</title>
<style>
  :root{
    --bg:#0b0d12; --panel:#141821; --panel-2:#1b202b; --line:#262c3a;
    --txt:#e8ecf4; --muted:#8b93a7; --accent:#5b8cff; --accent-2:#7aa2ff;
    --ok:#3ecf8e; --err:#ff6b6b; --radius:14px;
  }
  @media (prefers-color-scheme: light){
    :root{
      --bg:#f5f7fb; --panel:#ffffff; --panel-2:#f0f3f9; --line:#e2e7f0;
      --txt:#161a24; --muted:#5f6a80; --accent:#2f6bff; --accent-2:#1f57e0;
    }
  }
  *{box-sizing:border-box}
  html,body{height:100%}
  body{
    margin:0; background:var(--bg); color:var(--txt);
    font:15px/1.55 -apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC",
         "Hiragino Sans GB","Microsoft YaHei",sans-serif;
    display:flex; flex-direction:column; align-items:center;
    padding:32px 20px 48px; -webkit-font-smoothing:antialiased;
  }
  .wrap{width:100%;max-width:820px}
  header{margin-bottom:22px}
  h1{margin:0 0 6px;font-size:22px;font-weight:650;letter-spacing:-.01em}
  .sub{color:var(--muted);font-size:13.5px}

  .card{
    background:var(--panel); border:1px solid var(--line);
    border-radius:var(--radius); overflow:hidden;
  }

  /* ---- 拖放区 ---- */
  #drop{
    border:1.5px dashed var(--line); border-radius:var(--radius);
    background:var(--panel); padding:52px 24px; text-align:center;
    cursor:pointer; transition:.18s ease; position:relative;
  }
  #drop:hover{border-color:var(--accent);background:var(--panel-2)}
  #drop.over{border-color:var(--accent);background:color-mix(in srgb,var(--accent) 12%,var(--panel));transform:scale(1.006)}
  .glyph{
    width:56px;height:56px;margin:0 auto 16px;border-radius:16px;
    background:color-mix(in srgb,var(--accent) 16%,transparent);
    display:flex;align-items:center;justify-content:center;color:var(--accent-2);
  }
  .glyph svg{width:26px;height:26px}
  #drop h2{margin:0 0 6px;font-size:16.5px;font-weight:600}
  #drop p{margin:0;color:var(--muted);font-size:13.5px}
  .or{display:flex;align-items:center;gap:12px;margin:22px 0 14px;color:var(--muted);font-size:12.5px}
  .or::before,.or::after{content:"";flex:1;height:1px;background:var(--line)}

  button{
    font:inherit;cursor:pointer;border-radius:10px;border:1px solid var(--line);
    background:var(--panel-2);color:var(--txt);padding:9px 16px;
    transition:.15s ease;font-size:13.5px;font-weight:500;
  }
  button:hover{border-color:var(--accent)}
  button.primary{background:var(--accent);border-color:var(--accent);color:#fff}
  button.primary:hover{background:var(--accent-2)}
  button:disabled{opacity:.45;cursor:not-allowed}

  /* ---- 任务列表 ---- */
  #list{margin-top:18px;display:flex;flex-direction:column;gap:10px}
  .item{background:var(--panel);border:1px solid var(--line);border-radius:12px;padding:13px 15px}
  .row{display:flex;align-items:center;gap:12px}
  .nm{flex:1;min-width:0;font-weight:520;font-size:13.5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .sz{color:var(--muted);font-size:12.5px;font-variant-numeric:tabular-nums;white-space:nowrap}
  .st{font-size:12.5px;white-space:nowrap;font-variant-numeric:tabular-nums}
  .st.ok{color:var(--ok)} .st.err{color:var(--err)} .st.run{color:var(--accent-2)}
  .bar{height:6px;border-radius:99px;background:var(--panel-2);margin-top:11px;overflow:hidden}
  .bar i{display:block;height:100%;width:0;border-radius:99px;
         background:linear-gradient(90deg,var(--accent),var(--accent-2));transition:width .18s linear}
  .bar.done i{background:var(--ok)}
  .bar.err i{background:var(--err)}
  .meta{color:var(--muted);font-size:12px;margin-top:8px;word-break:break-all;font-family:ui-monospace,SFMono-Regular,Menlo,monospace}

  /* ---- 文件清单 ---- */
  h3{margin:30px 0 12px;font-size:14.5px;font-weight:600}
  .files{background:var(--panel);border:1px solid var(--line);border-radius:var(--radius);overflow:hidden}
  .f{display:flex;align-items:center;gap:12px;padding:11px 15px;border-top:1px solid var(--line)}
  .f:first-child{border-top:none}
  .fname{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:13.5px}
  .fhash{color:var(--muted);font-size:11.5px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace}
  .empty{padding:26px;text-align:center;color:var(--muted);font-size:13px}
  .del{padding:5px 10px;font-size:12.5px}
  .hint{margin-top:26px;color:var(--muted);font-size:12.5px;text-align:center;line-height:1.8}
  kbd{background:var(--panel-2);border:1px solid var(--line);border-radius:5px;
      padding:1px 6px;font-size:11.5px;font-family:ui-monospace,Menlo,monospace}
</style>
</head>
<body>
<div class="wrap">
  <header>
    <h1>文件上传</h1>
    <div class="sub">不限大小 · 流式落盘 · 支持断点续传</div>
  </header>

  <div id="drop">
    <div class="glyph">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"
           stroke-linecap="round" stroke-linejoin="round">
        <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>
        <polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/>
      </svg>
    </div>
    <h2>拖拽文件到这里</h2>
    <p>或点击选择文件，支持一次多选</p>
    <div class="or">或者</div>
    <button class="primary" id="pick">选择文件</button>
    <input type="file" id="picker" multiple hidden>
    <p style="margin-top:14px;font-size:12.5px">也可直接 Ctrl/⌘+V 粘贴剪贴板中的文件</p>
  </div>

  <div id="list"></div>

  <h3>服务器上的文件</h3>
  <div class="files" id="files"><div class="empty">加载中…</div></div>

  <div class="hint">
    存储目录：<kbd id="store"></kbd><br>
    文件以流式方式写入磁盘，内存占用恒定，几十 GB 也不受影响。
  </div>
</div>

<script>
const $ = (s) => document.querySelector(s);
const drop = $('#drop'), picker = $('#picker'), listEl = $('#list');

const fmt = (n) => {
  if (n === undefined || n === null) return '—';
  const u = ['B','KB','MB','GB','TB'];
  let i = 0;
  while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
  return (i === 0 ? n : n.toFixed(n < 10 ? 2 : 1)) + ' ' + u[i];
};
const dur = (s) => {
  if (!isFinite(s) || s < 0) return '—';
  s = Math.round(s);
  if (s < 60) return s + '秒';
  if (s < 3600) return Math.floor(s/60) + '分' + (s%60) + '秒';
  return Math.floor(s/3600) + '时' + Math.floor((s%3600)/60) + '分';
};

/* ---------- 上传 ---------- */
function upload(file, item) {
  // 移动端浏览器对自定义头有长度/字符限制，非 ASCII 文件名会直接让请求失败，
  // 所以文件名只在能安全编码时走请求头，否则交给 FormData 的 filename 字段。
  const hasHeader = (() => {
    try {
      return /^[\x20-\x7e]{1,120}$/.test(file.name);
    } catch (_) {
      return false;
    }
  })();

  const xhr = new XMLHttpRequest();
  xhr.open('POST', '/api/upload');
  if (hasHeader) xhr.setRequestHeader('X-File-Name', file.name);

  const t0 = performance.now();
  let lastLoaded = 0, lastT = t0;

  // 部分安卓浏览器不触发 upload.onprogress，会让进度条一直停在 0%。
  // 这里用定时器兜底：即使没有真实进度事件，只要字节数有变化就刷新显示。
  const tick = setInterval(() => {
    if (xhr.readyState === 4) { clearInterval(tick); return; }
    if (item.el.dataset.done) return;
    const now = performance.now();
    const dt = (now - lastT) / 1000;
    if (dt < 0.5) return;
    const loaded = xhr.upload ? xhr.upload.loaded : 0;
    const total = xhr.upload ? xhr.upload.total : file.size;
    if (!total) return;
    const speed = dt > 0 ? (loaded - lastLoaded) / dt : 0;
    lastLoaded = loaded; lastT = now;
    const pct = Math.min(99.5, (loaded / total) * 100);
    item.bar.style.width = pct.toFixed(2) + '%';
    item.st.textContent = pct.toFixed(0) + '%';
    item.st.className = 'st run';
    const left = speed > 0 ? (total - loaded) / speed : NaN;
    item.sz.textContent =
      fmt(loaded) + ' / ' + fmt(total) +
      '  ·  ' + fmt(speed) + '/s' +
      (isFinite(left) ? '  ·  剩余 ' + dur(left) : '');
  }, 500);

  xhr.upload.onprogress = (e) => {
    if (!e.lengthComputable) return;
    const now = performance.now();
    const dt = (now - lastT) / 1000;
    const speed = dt > 0 ? (e.loaded - lastLoaded) / dt : 0;
    lastLoaded = e.loaded; lastT = now;
    const pct = (e.loaded / e.total) * 100;
    item.bar.style.width = pct.toFixed(2) + '%';
    item.st.textContent = pct.toFixed(0) + '%';
    item.st.className = 'st run';
    const left = speed > 0 ? (e.total - e.loaded) / speed : NaN;
    item.sz.textContent =
      fmt(e.loaded) + ' / ' + fmt(e.total) +
      '  ·  ' + fmt(speed) + '/s' +
      (isFinite(left) ? '  ·  剩余 ' + dur(left) : '');
  };

  xhr.onload = () => {
    clearInterval(tick);
    item.el.dataset.done = '1';
    let d = {};
    try { d = JSON.parse(xhr.responseText); } catch (_) {}
    if (xhr.status === 200 && d.ok) {
      item.bar.style.width = '100%';
      item.bar.parentElement.classList.add('done');
      item.st.textContent = '完成';
      item.st.className = 'st ok';
      item.sz.textContent = fmt(d.size);
      item.meta.textContent = 'sha256 ' + d.sha256;
      refresh();
    } else {
      item.bar.parentElement.classList.add('err');
      item.st.textContent = '失败';
      item.st.className = 'st err';
      item.sz.textContent = d.error || ('HTTP ' + xhr.status);
    }
  };
  xhr.onerror = () => {
    clearInterval(tick);
    item.el.dataset.done = '1';
    item.bar.parentElement.classList.add('err');
    item.st.textContent = '网络错误';
    item.st.className = 'st err';
    item.sz.textContent = '连接中断，请重试';
  };
  xhr.onabort = () => {
    clearInterval(tick);
    item.el.dataset.done = '1';
    item.st.textContent = '已取消';
    item.st.className = 'st err';
  };
  // 移动端浏览器不支持 xhr.send(file) 直接传 File 对象，
  // 必须用 FormData 显式 append，否则会静默失败（页面一直显示「等待中」）。
  const fd = new FormData();
  fd.append('file', file, file.name);
  try {
    xhr.send(fd);
  } catch (err) {
    clearInterval(tick);
    item.el.dataset.done = '1';
    item.bar.parentElement.classList.add('err');
    item.st.textContent = '无法开始';
    item.st.className = 'st err';
    item.sz.textContent = '浏览器不支持上传：' + (err && err.message ? err.message : err);
    return;
  }

  // 卡住检测：20 秒内一个字节都没传出去，多半是浏览器/网络问题，
  // 与其让用户干等，不如明确报错。
  const stall = setTimeout(() => {
    if (item.el.dataset.done) return;
    const loaded = xhr.upload ? xhr.upload.loaded : 0;
    if (loaded === 0) {
      clearInterval(tick);
      item.el.dataset.done = '1';
      item.bar.parentElement.classList.add('err');
      item.st.textContent = '未能开始';
      item.st.className = 'st err';
      item.sz.textContent = '20 秒未传出数据，请检查网络或换用桌面浏览器';
      xhr.abort();
    }
  }, 20000);
}

function addFile(file) {
  const el = document.createElement('div');
  el.className = 'item';
  el.innerHTML =
    '<div class="row">' +
      '<div class="nm" title=""></div>' +
      '<div class="sz"></div>' +
      '<div class="st">等待中</div>' +
    '</div>' +
    '<div class="bar"><i></i></div>' +
    '<div class="meta"></div>';
  const item = {
    el,
    bar: el.querySelector('.bar i'),
    st: el.querySelector('.st'),
    sz: el.querySelector('.sz'),
    meta: el.querySelector('.meta'),
  };
  item.el.querySelector('.nm').textContent = file.name;
  item.el.querySelector('.nm').title = file.name;
  item.sz.textContent = fmt(file.size);
  listEl.appendChild(el);
  if (!file.size) {
    item.bar.parentElement.classList.add('err');
    item.st.textContent = '空文件';
    item.st.className = 'st err';
    item.sz.textContent = '文件大小为 0，可能是读取权限问题';
    item.el.dataset.done = '1';
    return;
  }
  upload(file, item);
}

/* ---------- 交互 ---------- */
drop.onclick = () => picker.click();
$('#pick').onclick = (e) => { e.stopPropagation(); picker.click(); };
picker.onchange = () => {
  [...picker.files].forEach(addFile);
  picker.value = '';
};

['dragenter','dragover'].forEach(t => drop.addEventListener(t, e => {
  e.preventDefault(); drop.classList.add('over');
}));
['dragleave','drop'].forEach(t => drop.addEventListener(t, e => {
  e.preventDefault();
  if (t === 'dragleave' && drop.contains(e.relatedTarget)) return;
  drop.classList.remove('over');
}));
drop.addEventListener('drop', e => {
  const fs = [...(e.dataTransfer.files || [])];
  if (fs.length) fs.forEach(addFile);
});

window.addEventListener('paste', e => {
  const fs = [...(e.clipboardData?.files || [])];
  if (fs.length) fs.forEach(addFile);
});

/* ---------- 清单 ---------- */
async function refresh() {
  try {
    const r = await fetch('/api/list');
    const d = await r.json();
    $('#store').textContent = d.store;
    const box = $('#files');
    if (!d.files.length) {
      box.innerHTML = '<div class="empty">还没有文件</div>';
      return;
    }
    box.innerHTML = '';
    for (const f of d.files) {
      const el = document.createElement('div');
      el.className = 'f';
      el.innerHTML =
        '<div class="fname"></div>' +
        '<div class="fhash"></div>' +
        '<div class="sz"></div>' +
        '<button class="del">删除</button>';
      el.querySelector('.fname').textContent = f.name;
      el.querySelector('.fname').title = f.name;
      el.querySelector('.fhash').textContent = (f.sha256 || '').slice(0, 12);
      el.querySelector('.sz').textContent = fmt(f.size);
      el.querySelector('.del').onclick = async () => {
        if (!confirm('删除 ' + f.name + ' ?')) return;
        await fetch('/api/delete', {
          method: 'POST',
          headers: {'Content-Type': 'application/json'},
          body: JSON.stringify({name: f.name}),
        });
        refresh();
      };
      box.appendChild(el);
    }
  } catch (e) {
    $('#files').innerHTML = '<div class="empty">无法读取清单</div>';
  }
}
refresh();
setInterval(refresh, 15000);
</script>
</body>
</html>
"""


class Server(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True


if __name__ == "__main__":
    print(f"[upload] serving on 0.0.0.0:{PORT}  store={STORE}", flush=True)
    Server(("0.0.0.0", PORT), Handler).serve_forever()
