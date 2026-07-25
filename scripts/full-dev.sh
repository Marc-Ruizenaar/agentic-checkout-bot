#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."

export NVM_DIR="${NVM_DIR:-$HOME/.nvm}"
if [ -s "$NVM_DIR/nvm.sh" ]; then
  # shellcheck source=/dev/null
  . "$NVM_DIR/nvm.sh"
  nvm use
fi

node -e "const major = +process.versions.node.split('.')[0]; if (major < 24) { console.error('Node 24+ required. Run: nvm use'); process.exit(1); }"

if [ ! -f .env.local ]; then
  echo "Missing .env.local — copy .env.example and fill in values first."
  exit 1
fi

npm install

PORT="${PORT:-3000}"
DEV_PID=""
NGROK_PID=""

cleanup() {
  [ -n "$DEV_PID" ] && kill "$DEV_PID" 2>/dev/null || true
  [ -n "$NGROK_PID" ] && kill "$NGROK_PID" 2>/dev/null || true
}
trap cleanup EXIT INT TERM

echo "Starting Next.js on port $PORT..."
npm run dev -- -p "$PORT" &
DEV_PID=$!

echo "Waiting for http://localhost:$PORT..."
for _ in $(seq 1 60); do
  if curl -sf "http://127.0.0.1:$PORT" >/dev/null 2>&1; then
    break
  fi
  sleep 1
done

if ! curl -sf "http://127.0.0.1:$PORT" >/dev/null 2>&1; then
  echo "Dev server did not start on port $PORT."
  exit 1
fi

if ! command -v ngrok >/dev/null 2>&1; then
  echo "ngrok is not installed. Install it from https://ngrok.com/download"
  exit 1
fi

echo "Starting ngrok..."
ngrok http "$PORT" --log=stdout >/tmp/agentic-checkout-bot-ngrok.log 2>&1 &
NGROK_PID=$!

get_ngrok_url() {
  node -e "
    const http = require('http');
    http.get('http://127.0.0.1:4040/api/tunnels', (res) => {
      let data = '';
      res.on('data', (chunk) => data += chunk);
      res.on('end', () => {
        try {
          const tunnels = JSON.parse(data).tunnels || [];
          const tunnel = tunnels.find((t) => t.public_url?.startsWith('https://'));
          process.stdout.write(tunnel?.public_url || '');
        } catch {
          process.exit(1);
        }
      });
    }).on('error', () => process.exit(1));
  "
}

NGROK_URL=""
for _ in $(seq 1 30); do
  NGROK_URL="$(get_ngrok_url 2>/dev/null || true)"
  if [ -n "$NGROK_URL" ]; then
    break
  fi
  sleep 1
done

if [ -z "$NGROK_URL" ]; then
  echo "Could not read ngrok public URL. Check http://127.0.0.1:4040"
  exit 1
fi

TELEGRAM_SETUP_SECRET="$(
  node -e "
    const fs = require('fs');
    const line = fs.readFileSync('.env.local', 'utf8')
      .split('\n')
      .find((row) => row.startsWith('TELEGRAM_SETUP_SECRET='));
    if (!line) process.exit(1);
    const value = line.slice('TELEGRAM_SETUP_SECRET='.length).trim();
    process.stdout.write(value.replace(/^['\"]|['\"]$/g, ''));
  "
)"

SETUP_URL="$NGROK_URL/api/telegram/setup?secret=$TELEGRAM_SETUP_SECRET"

echo ""
echo "ngrok: $NGROK_URL"
echo "Registering Telegram webhook..."
if curl -sf "$SETUP_URL"; then
  echo ""
  echo ""
  echo "Webhook registered. Message your bot on Telegram."
else
  echo ""
  echo "Webhook registration failed. Open this URL manually:"
  echo "$SETUP_URL"
fi
echo ""

wait "$DEV_PID"
