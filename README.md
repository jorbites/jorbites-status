# Jorbites Status

Public live status page for the **Jorbites** ecosystem, built with **Astro 7 (SSR)**, **React**, **Tailwind CSS v4**, and **Cloudflare Workers**.

## Monitored Services

| Group | Service | Check Method |
|---|---|---|
| Core Platform | **Jorbites Web App** (`jorbites.com`) | Protected `GET /api/health` (`X-API-Key`) checking MongoDB Atlas, Redis, and Upstash |
| Microservices | **Badge Forge** (`badge-forge.fly.dev`) | `GET /health` + `GET /version` |
| Microservices | **Jorbites Notifier** (`jorbites-notifier.fly.dev`) | `GET /health` |
| Microservices | **CMS Auth Worker** (`jorbites-cms-auth.jbonetv5.workers.dev`) | `GET /health` |
| Background Agents | **Kafkaroni** (Raspberry Pi) | Turso `kafka_offsets` heartbeat via `@libsql/client/web` |
| Background Agents | **Tagatoni** (Raspberry Pi) | Turso `audited_recipes` summary via `@libsql/client/web` |

All probes execute server-side on Cloudflare Workers (avoiding CORS issues and keeping API keys and Turso tokens off the client) with a 15-second response cache on `/` and `/api/status`.

## Local Development

```bash
pnpm install
cp .dev.vars.example .dev.vars
# Fill in JORBITES_HEALTH_API_KEY and optional read-only Turso tokens
pnpm dev
```

Run checks and tests:

```bash
pnpm test
pnpm check
pnpm build
```

## Deploying to Cloudflare Workers (`status.jorbites.com`)

1. Authenticate Wrangler once:
   ```bash
   pnpm dlx wrangler login
   ```
2. Set Worker secrets in Cloudflare:
   ```bash
   pnpm dlx wrangler secret put JORBITES_HEALTH_API_KEY
   pnpm dlx wrangler secret put KAFKARONI_TURSO_URL
   pnpm dlx wrangler secret put KAFKARONI_TURSO_TOKEN
   pnpm dlx wrangler secret put TAGATONI_TURSO_URL
   pnpm dlx wrangler secret put TAGATONI_TURSO_TOKEN
   ```
   *(Make sure `HEALTH_CHECK_API_KEY` in `jorbites`'s Vercel environment matches `JORBITES_HEALTH_API_KEY`.)*
3. Uncomment the `routes` block in `wrangler.jsonc` to bind `status.jorbites.com` on your Cloudflare zone:
   ```jsonc
   "routes": [
     { "pattern": "status.jorbites.com", "custom_domain": true }
   ]
   ```
4. Build and deploy:
   ```bash
   pnpm deploy
   ```
