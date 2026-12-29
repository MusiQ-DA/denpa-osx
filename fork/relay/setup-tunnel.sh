#!/bin/bash
# cloudflared tunnel login 済み (cert.pem あり) の前提で、denpa-relay 専用トンネルを
# 作成 → DNS 登録 → config 配置 → systemd 常駐 → 公開確認まで一気に行う。
# 使い方: RELAY_HOSTNAME=<公開ホスト名> ./setup-tunnel.sh
set -uo pipefail
CF=~/bin/cloudflared
HOSTNAME=${RELAY_HOSTNAME:?RELAY_HOSTNAME を指定してください (例: relay.example.com)}
cd ~/.cloudflared

if ! "$CF" tunnel list 2>/dev/null | grep -q "denpa-relay"; then
  "$CF" tunnel create denpa-relay || { echo "TUNNEL_CREATE_FAILED"; exit 1; }
fi
TID=$("$CF" tunnel list | awk '$2=="denpa-relay"{print $1}' | head -1)
echo "tunnel id: $TID"
[ -n "$TID" ] || { echo "NO_TUNNEL_ID"; exit 1; }

"$CF" tunnel route dns denpa-relay "$HOSTNAME" || echo "route dns: 既存の可能性 (続行)"

cat > ~/.cloudflared/config-relay.yml <<EOF
tunnel: $TID
credentials-file: /home/ubuntu/.cloudflared/$TID.json

ingress:
  - hostname: $HOSTNAME
    service: http://localhost:8792
  - service: http_status:404
EOF

sudo tee /etc/systemd/system/cloudflared-relay.service > /dev/null <<EOF
[Unit]
Description=cloudflared for denpa-relay
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=ubuntu
ExecStart=/home/ubuntu/bin/cloudflared --config /home/ubuntu/.cloudflared/config-relay.yml --no-autoupdate tunnel run
Restart=on-failure
RestartSec=3

[Install]
WantedBy=multi-user.target
EOF
sudo systemctl daemon-reload
sudo systemctl enable --now cloudflared-relay || { echo "SERVICE_START_FAILED"; exit 1; }
sleep 5
systemctl is-active cloudflared-relay

for i in $(seq 1 15); do
  if curl -fsS "https://$HOSTNAME/healthz"; then
    echo
    echo "PUBLIC_OK"
    exit 0
  fi
  sleep 4
done
echo "PUBLIC_CHECK_FAILED"
exit 1
