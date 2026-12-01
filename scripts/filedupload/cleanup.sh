#!/bin/bash
# 上传目录清理：
#   1) 删掉 7 天前的旧文件
#   2) 磁盘低于阈值时，按最旧优先继续删，直到回到安全水位
# 不会动 2 小时内的文件（防止删掉正在传的文件）。
set -u

STORE=/data/uploads
MIN_FREE_MB=2600      # 目标空闲
HARD_FREE_MB=1800     # 低于此值开始删
KEEP_HOURS=2          # 不删比这更新的
MAX_AGE_DAYS=7

[ -d "$STORE" ] || exit 0

log() { echo "[upload-cleanup] $(date '+%F %T') $*"; }

# 1) 删过期的大文件
find "$STORE" -maxdepth 1 -type f ! -name '*.part' -mtime +$MAX_AGE_DAYS -print -delete 2>/dev/null | wc -l \
  | { read n; log "删除 ${MAX_AGE_DAYS} 天前的文件: $n 个"; }

# 2) 磁盘保护
free_mb() { df -Pm "$STORE" | awk 'NR==2{print $4}'; }

while :; do
  f="$(free_mb)"
  [ "$f" -ge "$HARD_FREE_MB" ] && break

  victim="$(find "$STORE" -maxdepth 1 -type f ! -name '*.part' -mmin +$((KEEP_HOURS * 60)) \
            -printf '%T@ %s %p\n' 2>/dev/null | sort -n | head -1 | cut -d' ' -f3-)"
  if [ -z "$victim" ]; then
    log "磁盘 ${f}MB 偏低，但无可删文件（${KEEP_HOURS}h 内文件受保护）"
    break
  fi

  sz="$(stat -c %s "$victim" 2>/dev/null || echo 0)"
  rm -f "$victim" "$victim.sha256"
  log "磁盘 ${f}MB 偏低，删除最旧文件: $(basename "$victim") ($((sz / 1024 / 1024))MB)"
  sleep 2
done

log "当前空闲 $(free_mb)MB"
