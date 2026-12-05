# uake-tunnel-retry

Cloudflare Worker used in front of a SillyTavern (or similar) origin behind Cloudflare Tunnel.

## What it does

- Retries transient tunnel/upstream failures (`502/503/504/530`) and shows a Chinese “reconnecting” HTML page instead of raw CF errors.
- Caches cacheable SillyTavern static assets at the edge.
- Exposes an authenticated OpenAI-compatible relay under `/relay/v1/*` that forwards to an upstream API (default `https://api.daitu.cc`, overridable).

## Secrets / bindings

Set these with Wrangler (do **not** commit real values):

```bash
wrangler secret put ST_API_KEY
wrangler secret put ST_CHAT_API_KEY
```

Optional:

- `RELAY_UPSTREAM` — upstream base URL (defaults to the public host documented in `src/worker.js`)

For local `wrangler dev`, copy `.dev.vars.example` to `.dev.vars` and fill placeholders.

## Deploy

```bash
npm i
npx wrangler deploy
```

Route or custom domains (e.g. `chat.example.com/*`) are configured in the Cloudflare dashboard / Wrangler routes — not stored with credentials in this repo.

## License

MIT
