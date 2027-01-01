# Vite production build and deployment pipeline (LM-286)

The frontend is built with Vite into `frontend/dist` and served as static files by
`deploy/Caddyfile` (see [deployment.md](./deployment.md)).

## Build configuration

`frontend/vite.config.js` pins the production output:

- `outDir: 'dist'`, `emptyOutDir: true`, `sourcemap: false`, `target: 'es2020'`.
- `manualChunks` splits React / React Router and `axios` / `lucide-react` into
  long-lived vendor chunks so application deploys do not invalidate the vendor cache.

`VITE_API_URL` is a **build-time** variable: Vite replaces `import.meta.env.VITE_API_URL`
in the emitted JavaScript. Set it to the public HTTPS origin of the API before building:

```bash
cp frontend/.env.production.example frontend/.env.production
# set VITE_API_URL=https://app.example.com in frontend/.env.production
npm run build:verify
```

`npm run build:verify` runs `npm run build` followed by `frontend/scripts/verify-build.mjs`,
which checks that:

1. `dist/index.html` exists and references hashed `/assets/*.js` and `/assets/*.css`.
2. Every emitted file is non-empty and no `.env*`, `node_modules/` or `.map` files leaked.
3. `VITE_API_URL` (resolved from the environment or `frontend/.env.production` via
   Vite's `loadEnv`, matching the build) is required — verification fails loudly when
   unset — and that origin is baked into the JS bundle with the
   `http://localhost:4000` development fallback absent.

## CI pipeline

`.github/workflows/frontend-build.yml` runs on pushes to `main` and pull requests touching
`frontend/`, `shared/` or lockfiles:

1. `npm ci` (workspace dependencies).
2. `VITE_API_URL=https://app.example.com npm run build`.
3. `npm run verify:build -w @life-memory/frontend` with the same `VITE_API_URL`.
4. Uploads `frontend/dist` as the `frontend-dist` artifact (14-day retention) for deployment.

No secrets are stored in the workflow; `VITE_API_URL` is a public origin, never a credential.
