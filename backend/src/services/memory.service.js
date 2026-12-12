import { randomUUID } from 'node:crypto';
import { db } from '../db/store.js';
import { HttpError } from '../lib/http-error.js';

function toMemory(user, input) {
  const timestamp = new Date().toISOString();
  return {
    id: randomUUID(),
    userId: user.id,
    title: input.title,
    description: input.description ?? '',
    date: input.date ? new Date(input.date).toISOString() : null,
    location: input.location ?? null,
    categoryId: input.categoryId ?? null,
    tagIds: input.tagIds ?? [],
    isFavorite: input.isFavorite ?? false,
    createdAt: timestamp,
    updatedAt: timestamp,
  };
}

/** Only copy fields the client actually sent, so PATCH stays a true partial update. */
function toPatch(input) {
  const patch = {};

  if (input.title !== undefined) patch.title = input.title;
  if (input.description !== undefined) patch.description = input.description;
  if (input.date !== undefined) patch.date = input.date ? new Date(input.date).toISOString() : null;
  if (input.location !== undefined) patch.location = input.location;
  if (input.categoryId !== undefined) patch.categoryId = input.categoryId;
  if (input.tagIds !== undefined) patch.tagIds = input.tagIds;
  if (input.isFavorite !== undefined) patch.isFavorite = input.isFavorite;

  return patch;
}

/**
 * Load a memory and make sure it belongs to the current user.
 * A missing memory and someone else's memory look identical (404) so the API
 * never reveals that an id exists.
 */
async function findOwnedMemory(user, id) {
  const memory = await db.findMemoryById(id);
  if (!memory || memory.userId !== user.id) {
    throw new HttpError(404, 'Memory not found');
  }
  return memory;
}

export async function createMemory(user, input) {
  const memory = toMemory(user, input);
  return db.createMemory(memory);
}

export async function listMemories(user) {
  return db.listMemoriesByUser(user.id);
}

export async function getMemory(user, id) {
  return findOwnedMemory(user, id);
}

export async function updateMemory(user, id, input) {
  await findOwnedMemory(user, id);

  const patch = toPatch(input);
  const memory = await db.updateMemory(id, {
    ...patch,
    updatedAt: new Date().toISOString(),
  });

  return memory;
}

export async function deleteMemory(user, id) {
  await findOwnedMemory(user, id);
  await db.deleteMemory(id);
  return { deleted: true };
}
