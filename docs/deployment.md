# Production Deployment Runbook (LM-285, LM-286, LM-288)

How to deploy LIFE MEMORY: the Express API (`backend/`), a managed PostgreSQL
database with pgvector, and the static React build (`frontend/dist`).

Prerequisites:

- Node.js >= 20 and npm >= 10 (see `engines` in the root `package.json`).
- A managed PostgreSQL instance that provides **pgvector >= 0.5.0** and `citext`.
- An HTTPS reverse proxy in front of the API. The ready-to-use Caddy config
  (`deploy/Caddyfile`), certificate issuance, HSTS and verification steps are in
  [docs/https.md](./https.md); this runbook covers what the application needs
  from it.
- A persistent directory/volume for `MEDIA_STORAGE_DIR` (uploaded private media).

## 1. Install and build

From the repository root on the server or build host:

```bash
npm ci
npm run build        # Vite production build -> frontend/dist
```

`frontend/.env.production` (template: `frontend/.env.production.example`) is read
at **build time** by Vite and baked into `frontend/dist`. Copy the template and
set placeholders before building:

```bash
cp frontend/.env.production.example frontend/.env.production
```

- `VITE_API_URL` is read by `frontend/src/lib/api.js` as
  `import.meta.env.VITE_API_URL ?? 'http://localhost:4000'`. In production it
  **must** be set, otherwise the bundle tries to call `localhost:4000`.
- Use the public HTTPS origin of the API with no trailing slash and no `/api`
  suffix (the client appends `/api/...` paths itself), e.g.
  `https://app.example.com`. For a single-origin deployment behind one reverse
  proxy, that is the site origin (same value as backend `CORS_ORIGIN` and
  `FRONTEND_URL`). An empty value also resolves to the site origin, but setting
  the explicit HTTPS origin is the documented default.
- Only `VITE_`-prefixed values reach the browser. Never put secrets, API keys
  or `DATABASE_URL` in `frontend/.env*`.

## 2. Provision the managed PostgreSQL database

1. Create the database and an application role with a strong password. Use a
   TLS connection string in `DATABASE_URL` (e.g. `?sslmode=require`; use
   `verify-full` with the provider CA bundle where available).
2. Pre-create the required extensions **once as an admin/superuser** of the
   managed instance (the application role usually cannot create extensions):

   ```sql
   CREATE EXTENSION IF NOT EXISTS vector;
   CREATE EXTENSION IF NOT EXISTS citext;
   ```

3. Apply the migrations. `prisma migrate dev` (`npm run db:migrate`) needs a
   shadow database and extension rights; **do not use it in production**. Use:

   ```bash
   npm run db:deploy -w @life-memory/backend   # prisma migrate deploy
   npm run db:generate -w @life-memory/backend # prisma generate (also runs on npm ci)
   ```

4. Verify the migration and the pgvector HNSW index survived:

   ```sql
   SELECT extname FROM pg_extension WHERE extname IN ('vector', 'citext');
   SELECT indexname FROM pg_indexes
   WHERE tablename = 'memory_embeddings'
     AND indexname = 'memory_embeddings_embedding_hnsw_idx';
   ```

   The initial migration creates the `vector`/`citext` extensions, the
   `vector(1536)` column and the HNSW index by hand. Every future migration must
   preserve `memory_embeddings_embedding_hnsw_idx` (see README, Database schema).
   `npm run db:status -w @life-memory/backend` reports migration status.

The API still falls back to the JSON store when `DATABASE_URL` is unset, so make
sure `DATABASE_URL` is present in the production environment.

## 3. Configure backend environment variables

Copy `backend/.env.production.example` to `backend/.env` or `backend/.env.production`
and replace every placeholder, or inject the same variables from the process
manager. `backend/src/config/env.js` validates the environment on startup with
Zod and refuses to start when it is malformed.

Rules:

- `.env` files and filled production templates are gitignored. Never commit real
  secrets, generated `JWT_SECRET` values, database passwords or provider keys.
- `NODE_ENV=production` is required by the template; it makes the refresh cookie
  `Secure` and enables production validation (for example `JWT_SECRET` is
  mandatory and `DEV_MAIL_LINKS=true` is rejected).
- `CORS_ORIGIN` and `FRONTEND_URL` must be the public HTTPS origins, exact and
  without wildcards (see `docs/rate-limiting-cors.md`).
- `MAIL_TRANSPORT=webhook` with `MAIL_WEBHOOK_URL` is required to deliver
  verification and password-reset emails; never use `console` in production.
- `TRUST_PROXY` (see below) must match the reverse proxy in front of the API.
- Only the variables in `backend/.env.production.example` are needed; AI
  variables are optional unless `AI_RETRIEVAL_MODE=semantic`, which also
  requires `OPENAI_API_KEY`. Never add backend secrets to the frontend.

If you store the file as `backend/.env.production` rather than `backend/.env`,
either pass `--env-file=.env.production` to Node from the `backend/` directory
or let the process manager inject its values (real environment variables take
precedence over dotenv). `dotenv.config()` in `backend/src/config/env.js` reads
`backend/.env` relative to the working directory, and `npm run start` from the
repository root runs the backend with `backend/` as its working directory.

## 4. Start the API

```bash
npm run start
```

This runs `node src/server.js` in the backend workspace (`PORT` defaults to
4000). For production, run it under a process manager or systemd so it restarts
on failure and loads the production environment. Example unit:

```ini
[Unit]
Description=LIFE MEMORY API
After=network.target

[Service]
User=life-memory
WorkingDirectory=/srv/life-memory
EnvironmentFile=/srv/life-memory/backend/.env.production
ExecStart=/usr/bin/npm run start
Restart=on-failure

[Install]
WantedBy=multi-user.target
```

`MEDIA_STORAGE_DIR` must point at a persistent, backed-up path writable by the
service user.

## 5. Reverse proxy and trust proxy

The API sits behind an HTTPS reverse proxy. Use `deploy/Caddyfile` and the
steps in [docs/https.md](./https.md); it terminates TLS on 443, redirects HTTP
80 → HTTPS, adds HSTS, serves `frontend/dist`, and proxies `/api` to
`127.0.0.1:4000`:

```bash
caddy run --config deploy/Caddyfile --adapter caddyfile
```

Application-level requirements:

- **Real client IPs for rate limiting.** Rate limiting is keyed on `req.ip`,
  and `X-Forwarded-For` is ignored unless Express `trust proxy` is configured.
  Set `TRUST_PROXY` to match your proxy topology: the hop count (`TRUST_PROXY=1`
  for the single Caddy hop in `deploy/Caddyfile`) or the proxy's exact IP/subnet
  list, for example `TRUST_PROXY=10.0.0.0/8,172.16.0.0/12`. Values such as `*`
  or `true` are rejected by validation because they let clients spoof their IP
  and bypass limits. See `docs/rate-limiting-cors.md`.
- **HTTPS everywhere.** The refresh cookie is `Secure` in production and CORS
  origins must be HTTPS. The proxy overwrites client-supplied `X-Forwarded-*`
  headers and forwards `/api` to the Node process only on loopback.
- **Keep the API off the public internet.** The backend listens on `HOST`
  (default `127.0.0.1`) and `PORT` (default `4000`); firewall off 4000 and only
  expose 80/443 on the proxy.
- **Certificate renewal.** Automatic via Caddy/ACME; DNS must point at the host
  and ports 80/443 must stay reachable. See [docs/https.md](./https.md).

## 6. Serve the frontend

Upload `frontend/dist` to a static host or serve it from the reverse proxy.
`deploy/Caddyfile` serves `/srv/life-memory/frontend/dist` and already:

- Maps `/api` to the backend process (`127.0.0.1:4000`).
- Serves `index.html` as the SPA fallback for every non-API, non-asset route
  (`/login`, `/memories`, `/reset-password`, `/statistics`, etc.) so React
  Router handles deep links and email verification/reset links directly.
- Caches hashed assets under `assets/` long-term (`immutable`); `index.html` is
  `no-cache` (it references the current bundle hashes).
- Adds HSTS over HTTPS and redirects HTTP to HTTPS (see [docs/https.md](./https.md)).

## 7. Smoke test

- `GET https://app.example.com/api/health` returns `200` over a valid certificate.
- `curl -I http://app.example.com/` redirects to HTTPS, and HTTPS responses
  carry `Strict-Transport-Security` (see `docs/https.md`).
- The API log shows `[life-memory] api ready ... (production)`.
- Register/login sets a `Secure` `HttpOnly` refresh cookie and refreshing works
  from the deployed frontend origin.
- Password reset sends through `MAIL_WEBHOOK_URL` and the link points at
  `FRONTEND_URL`.
- A burst of requests from one client returns `429` with separate buckets for
  distinct client IPs (confirms `TRUST_PROXY` is right).
- Server restart still serves previously uploaded media (confirms the persistent
  `MEDIA_STORAGE_DIR`).

## 8. Frontend build pipeline and database backups

- Vite production build, output verification and CI artifact publishing:
  [docs/frontend-build.md](./frontend-build.md) (LM-286).
- Recurring PostgreSQL backups, retention and restore drills:
  [docs/backups.md](./backups.md) (LM-288).
