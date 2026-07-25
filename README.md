# Agentic Checkout Bot

Telegram bot that orders from a WooCommerce store in chat. Demo for agentic B2B checkout (blog companion project).

## Stack

- Next.js (API routes for Telegram webhook)
- WooCommerce REST API
- Optional DeepSeek for natural-language parsing

## Prerequisites

- **Node 24** — always run this before install or dev:

  ```bash
  nvm use 24
  ```

  The repo pins this in `.nvmrc`. Without Node 24, `npm run dev` / `npm run build` will fail.

## Setup

1. Copy `.env.example` to `.env.local` and fill in values.
2. `nvm use 24 && npm install && npm run dev`

### Local dev (ngrok)

Telegram webhooks require HTTPS. Tunnel your local server, then register the webhook once:

```bash
ngrok http 3000
```

Open:

```
https://YOUR-NGROK-URL/api/telegram/setup?secret=YOUR_TELEGRAM_SETUP_SECRET
```

### Production

1. Deploy to Vercel (or similar) with HTTPS.
2. Register webhook once:
   ```
   https://YOUR-DOMAIN/api/telegram/setup?secret=YOUR_TELEGRAM_SETUP_SECRET
   ```

### Try it

Message your bot on Telegram.

## Test message

```
5x 120-grit sandpaper and Titebond III
```

## WooCommerce

- Create REST API keys (Read/Write) under WooCommerce → Settings → Advanced → REST API.
- Store must be HTTPS.
- Add products with clear names the search API can match.

## Portfolio link

Blog post lives in the [portfolio](https://github.com/) repo. Link to your bot with `https://t.me/your_bot_username`.
