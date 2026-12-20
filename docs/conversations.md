# Conversations and messages (LM-260)

AI chat sessions are stored per user in `conversations` and `messages`. This ticket replaces the
501 stubs with real persistence and account-scoped APIs. Retrieval and grounded answer generation
(LM-264/265) build on this surface; see [ai-rag.md](./ai-rag.md).

## Data model

| Table | Columns | Notes |
| --- | --- | --- |
| `conversations` | `id`, `user_id`, `title`, `created_at`, `updated_at` | `@@unique([id, user_id])` so messages can reference the owner-safe pair; ordered by `updated_at` |
| `messages` | `id`, `conversation_id`, `user_id`, `role`, `content`, `created_at` | composite FK `(conversation_id, user_id) → conversations (id, user_id)` with `ON DELETE CASCADE` |

`role` is the existing `message_role` enum (`user`, `assistant`, `system`). New messages sent by a
client are always `role: 'user'`; assistant replies are written by the RAG service in LM-265.

The JSON store (`backend/src/db/store.js`) mirrors these shapes until the data layer switches to
Prisma. Both layers enforce the same rule: reads are filtered by `userId`, and a message insert
checks that the conversation belongs to the caller **inside the serialized write**.

Prisma migration: [`backend/prisma/migrations/20261218100000_conversation_isolation`](../backend/prisma/migrations/20261218100000_conversation_isolation/migration.sql)
adds the composite unique, backfills `messages.user_id` from the parent conversation, replaces the
single-column FK, and adds a `(user_id, created_at)` index.

## API

All routes require `Authorization: Bearer <accessToken>`.

| Method | Endpoint | Body | Result |
| --- | --- | --- | --- |
| GET | `/api/conversations` | — | `{ conversations: [...] }`, newest first |
| POST | `/api/conversations` | `{ title? }` | `201 { conversation }` (default title "New conversation") |
| GET | `/api/conversations/:id/messages` | — | `{ messages: [...] }` in chronological order |
| POST | `/api/conversations/:id/messages` | `{ content }` | `201 { message, reply }` — the stored user message and its grounded assistant reply |

Validation uses shared Zod schemas (`createConversationSchema`, `sendMessageSchema`); both are
`.strict()` and return `400` with field-level issues. A missing **or foreign** conversation returns
`404` — never 403 — so existence is not leaked.

## Isolation

- `req.user.id` is the only source of ownership; no `userId` is accepted from the request body.
- `db.findConversationForUser`, `db.listConversationsByUser`, `db.listMessagesForConversation` and
  `db.createMessageForConversation` all bind the caller's id.
- Deleting a user removes their conversations and all messages in them.
- The composite FK in SQL is the last line of defence if a future query forgets to filter.

## Tests

`npm test -w @life-memory/backend` includes `backend/test/conversations.test.js`, which starts the
real Express app against a temporary store and checks create/list, ordered messages (user + assistant
replies), foreign-account 404s on read **and** write, validation, and cascade on account deletion.
`backend/test/rag.test.js` covers the answer pipeline; see [ai-rag.md](./ai-rag.md).
