# LIFE MEMORY

Personal memory platform. This repository is an npm workspaces monorepo:

```
LM/
├── backend/   Express REST API (routes → controllers → services)
├── frontend/  React + Vite client (Tailwind CSS, React Router, Axios, Lucide React)
└── shared/    Zod validation schemas imported by BOTH sides
```

## Prerequisites

- Node.js >= 20, npm >= 10
- PostgreSQL + pgvector (Epic 02)

## Setup

```bash
npm install                       # installs all workspaces from the root
cp backend/.env.example backend/.env
cp frontend/.env.example frontend/.env
# fill in the real values in both .env files — never commit them
```

## Run

```bash
npm run dev        # backend on :4000, frontend on :5173
npm run build      # production frontend bundle
npm run start      # production backend
```

Backend health check: `GET http://localhost:4000/api/health`

## Environment strategy (LM-214)

- Backend secrets/DB config live in `backend/.env`, loaded and validated by `backend/src/config/env.js` with Zod. The app refuses to start with a malformed environment, and requires `JWT_SECRET` in production.
- Frontend config lives in `frontend/.env`; only variables prefixed with `VITE_` are exposed to the browser. Never put a secret there.
- `.env` files are ignored by Git; only `.env.example` templates are committed.

## Shared validation (LM-215)

Import the same schemas on both sides so client and server agree on the contract:

```js
import { registerSchema, createMemorySchema } from '@life-memory/shared';
```

- Server: `router.post('/path', validate(registerSchema), controller)` (`backend/src/middleware/validate.js`).
- Client: `registerSchema.safeParse(formValues)` before submitting.

## API endpoints

Auth uses short-lived JWT access tokens (15 min) plus refresh tokens (7 days). Send the access
token as `Authorization: Bearer <token>`.

| Method | Endpoint | Auth | Purpose |
| --- | --- | --- | --- |
| POST | `/api/auth/register` | — | Create an account (LM-230 / Epic 03) |
| POST | `/api/auth/login` | — | Sign in |
| POST | `/api/auth/refresh` | — | Exchange a refresh token |
| GET | `/api/auth/me` | ✅ | Read the current profile (LM-228) |
| PATCH | `/api/auth/me` | ✅ | Update name / email (LM-228) |
| PUT | `/api/auth/me/password` | ✅ | Change password, invalidating other sessions |
| DELETE | `/api/auth/me` | ✅ | Delete the account and its data (LM-229) |
| GET | `/api/memories` | ✅ | List the current user's memories |
| POST | `/api/memories` | ✅ | Create a memory (LM-240) |
| GET | `/api/memories/:id` | ✅ | Read one memory (owner only) (LM-241) |
| PATCH | `/api/memories/:id` | ✅ | Partially update a memory (LM-241) |
| DELETE | `/api/memories/:id` | ✅ | Delete a memory (LM-241) |

Until Epic 02 adds PostgreSQL + pgvector, data is persisted in `backend/data/db.json`
(gitignored). Point `STORE_FILE` at another path if needed; services already talk to an async
repository so swapping the store does not change the API.

## Git workflow

See [CONTRIBUTING.md](./CONTRIBUTING.md) for branching conventions and commit rules.
