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

### Scaffolded resources (LM-222)

Route → controller → service modules exist for every remaining resource so feature tickets can
fill in the logic without touching the wiring. Resources that are already backed by the store are
fully working; the rest return `501 Not Implemented` with the ticket that will finish them.

| Method | Endpoint | Purpose |
| --- | --- | --- |
| GET | `/api/favorites` | List the user's favorite memories (LM-246) |
| PUT | `/api/favorites/:memoryId` | Mark a memory as favorite (LM-246) |
| DELETE | `/api/favorites/:memoryId` | Remove the favorite mark (LM-246) |
| GET / POST | `/api/categories` | List / create categories (LM-248) |
| PATCH / DELETE | `/api/categories/:id` | Rename/recolor or delete a category (LM-248) |
| GET / POST | `/api/tags` | List / create tags (LM-249) |
| PATCH / DELETE | `/api/tags/:id` | Rename or delete a tag (LM-249) |
| GET / POST | `/api/memories/:id/media` | List / upload media — 501 until LM-245 |
| DELETE | `/api/memories/:id/media/:mediaId` | Delete media — 501 until LM-245 |
| GET / POST | `/api/conversations` | AI conversations — 501 until Epic 07 |
| GET / POST | `/api/conversations/:id/messages` | AI messages — 501 until Epic 07 |

Categories and tags are per-user and unique by name (case-insensitive): a duplicate returns `409`.
Deleting a category clears it from the user's memories; deleting a tag strips it from their tag
lists. Both lookups return `404` for another user's resource.

Until Epic 02 adds PostgreSQL + pgvector, data is persisted in `backend/data/db.json`
(gitignored). Point `STORE_FILE` at another path if needed; services already talk to an async
repository so swapping the store does not change the API.

## Git workflow

See [CONTRIBUTING.md](./CONTRIBUTING.md) for branching conventions and commit rules.
