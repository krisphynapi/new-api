#!/bin/bash
# 手动 DNS-01 签发证书。
#
# 为什么不用 acme.sh 的 dns_cf 插件：服务器上保存的是 zone 权限的 CF API Token，
# 拿不到 CF_Account_ID，插件会报 "invalid domain"。
# 改为：acme.sh 手动模式生成 TXT → 调 CF API 写入 → --renew 续签 → 清理 TXT。
set -e

DOMAIN="${1:?用法: sign_dns01.sh <domain>}"
ZONE_ID=bcd47fe232f3191c2349eeb46f446036
CF_TOKEN="$(grep '^SAVED_CF_Token=' /root/.acme.sh/account.conf | cut -d= -f2- | tr -d "'")"
CF_API="https://api.cloudflare.com/client/v4/zones/$ZONE_ID/dns_records"
TXT_NAME="_acme-challenge.$DOMAIN"
DOMAIN_KEY="/root/.acme.sh/${DOMAIN}_ecc"

cf_add_txt() {
  curl -s --max-time 25 -X POST -H "Authorization: Bearer $CF_TOKEN" \
    -H 'Content-Type: application/json' \
    -d "{\"type\":\"TXT\",\"name\":\"$TXT_NAME\",\"content\":\"$1\",\"ttl\":60}" \
    "$CF_API" | python3 -c 'import sys,json;print("  TXT 已写入:",json.load(sys.stdin).get("success"))'
}

cf_del_txt() {
  local id
  id="$(curl -s --max-time 25 -H "Authorization: Bearer $CF_TOKEN" \
    "$CF_API?name=$TXT_NAME&type=TXT" | python3 -c '
import sys,json
d=json.load(sys.stdin)
r=d.get("result") or []
print(r[0]["id"] if r else "")')"
  if [ -n "$id" ]; then
    curl -s --max-time 25 -X DELETE -H "Authorization: Bearer $CF_TOKEN" \
      "$CF_API/$id" > /dev/null && echo "  TXT 已清理"
  fi
}

MANUAL_FLAG="--yes-I-know-dns-manual-mode-enough-go-ahead-please"

echo "[0] 清理可能残留的 TXT"
cf_del_txt || true

echo "[1/3] 生成 TXT 值"
VAL="$(/root/.acme.sh/acme.sh --issue --dns $MANUAL_FLAG \
  -d "$DOMAIN" --keylength ec-256 --server letsencrypt 2>&1 || true)"
TXT_VAL="$(echo "$VAL" | grep -oE "TXT value: '[A-Za-z0-9_-]+'" | head -1 | sed "s/.*'\(.*\)'/\1/")"

if [ -z "$TXT_VAL" ]; then
  echo "!! 解析 TXT 失败，输出如下："
  echo "$VAL" | tail -15
  exit 1
fi
echo "  TXT 值: $TXT_VAL"

echo "[2/3] 写入 DNS 并等待生效"
cf_add_txt "$TXT_VAL"
sleep 20

echo "[3/3] 用 --renew 完成签发"
OUT="$(/root/.acme.sh/acme.sh --renew --dns $MANUAL_FLAG \
  -d "$DOMAIN" --keylength ec-256 --server letsencrypt \
  --dnssleep 20 2>&1 || true)"
echo "$OUT" | tail -10

if echo "$OUT" | grep -q 'Le_NextRenewTimeStr'; then
  echo "  签发成功"
  cf_del_txt || true
  echo "SIGN_OK"
else
  echo "  仍未完成，尝试再跑一次 --renew"
  OUT2="$(/root/.acme.sh/acme.sh --renew --dns $MANUAL_FLAG \
    -d "$DOMAIN" --keylength ec-256 --server letsencrypt --dnssleep 25 2>&1 || true)"
  echo "$OUT2" | tail -10
  cf_del_txt || true
  echo "SIGN_DONE"
fi
