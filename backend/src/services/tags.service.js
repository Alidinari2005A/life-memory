import { randomUUID } from 'node:crypto';
import { db } from '../db/store.js';
import { HttpError } from '../lib/http-error.js';

const now = () => new Date().toISOString();

export async function listTags(user) {
  return db.listTagsByUser(user.id);
}

export async function createTag(user, input) {
  if (await db.findTagByName(user.id, input.name)) {
    throw new HttpError(409, 'A tag with that name already exists');
  }

  const timestamp = now();
  return db.createTag({
    id: randomUUID(),
    userId: user.id,
    name: input.name,
    createdAt: timestamp,
    updatedAt: timestamp,
  });
}

export async function updateTag(user, id, input) {
  if (input.name) {
    const existing = await db.findTagByName(user.id, input.name);
    if (existing && existing.id !== id) {
      throw new HttpError(409, 'A tag with that name already exists');
    }
  }

  // Tags only carry a name; colour from the shared schema is ignored here.
  const patch = { updatedAt: now() };
  if (input.name !== undefined) patch.name = input.name;

  const tag = await db.updateTagForUser(id, user.id, patch);
  if (!tag) {
    throw new HttpError(404, 'Tag not found');
  }

  return tag;
}

export async function deleteTag(user, id) {
  const deleted = await db.deleteTagForUser(id, user.id);
  if (!deleted) {
    throw new HttpError(404, 'Tag not found');
  }

  return { deleted: true };
}
