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

## Database schema (LM-219 / LM-220)

The PostgreSQL schema lives in `backend/prisma/schema.prisma` and the initial migration in
`backend/prisma/migrations/20261212213000_init/migration.sql`. Field names stay camelCase in the
client and map to snake_case tables/columns:

| Table | Purpose |
| --- | --- |
| `users` | Account + bcrypt password hash; deleting a user cascades to everything below |
| `categories` | Per-user, unique name, optional colour, `is_default` for seeded rows (LM-247) |
| `tags` | Per-user, unique name (LM-249) |
| `memories` | Title, description, `memory_date`, location, optional category, `is_favorite` |
| `memory_tag` | Many-to-many memories ↔ tags (composite primary key) |
| `media_files` | Uploaded files attached to a memory (LM-245) |
| `favorites` | Explicit user ↔ memory favorite rows, unique per pair (LM-246) |
| `memory_embeddings` | 1:1 with a memory: `vector(1536)` column + HNSW cosine index |
| `conversations` | AI assistant threads per user (Epic 07) |
| `messages` | `user` / `assistant` / `system` messages inside a conversation |

Deleting a user cascades through all of their rows. Deleting a category sets
`memories.category_id` to `NULL`; deleting a memory cascades to its tag links, media, favorite
rows and embedding. Indexes cover the timeline (`user_id`, `memory_date`), favourites and
category filters.

### Apply it

```bash
cd backend
cp .env.example .env      # set DATABASE_URL
npm run db:migrate        # prisma migrate dev — creates the database and applies migrations
npm run db:generate       # regenerate @prisma/client after editing the schema
npm run db:studio         # optional GUI
```

The migration runs `CREATE EXTENSION IF NOT EXISTS vector`. If your database user cannot create
extensions, install pgvector once as a superuser before migrating:

```bash
psql -d life_memory -c 'CREATE EXTENSION IF NOT EXISTS vector'
```

The embedding column is `vector(1536)` (OpenAI `text-embedding-3-small`); changing the dimension
needs a new migration. Prisma cannot express the HNSW access method, so the migration creates that
index by hand and the schema declares it by name to keep `migrate dev` from dropping it. The API still runs on the JSON store until the data layer is switched to
Prisma in follow-up tickets (LM-221 onward).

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

Until Epic 02 adds PostgreSQL + pgvector, data is persisted in `backend/data/db.json`
(gitignored). Point `STORE_FILE` at another path if needed; services already talk to an async
repository so swapping the store does not change the API.

## Git workflow

See [CONTRIBUTING.md](./CONTRIBUTING.md) for branching conventions and commit rules.
