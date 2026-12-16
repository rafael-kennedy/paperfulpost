#!/bin/sh
pkill -f "wrangler dev" ; pkill workerd; sleep 2
cd /home/user/paperfulpost/spikes
(WRANGLER_SEND_METRICS=false nohup pnpm exec wrangler dev -c worker/api.wrangler.jsonc -c worker/vault.wrangler.jsonc --port 8791 --show-interactive-dev-session=false > /tmp/wr.log 2>&1 &)
for i in $(seq 1 30); do curl -s -m 2 -o /dev/null localhost:8791/ >/dev/null && break; sleep 1; done
curl -s -m 60 localhost:8791/libs >/dev/null || true
