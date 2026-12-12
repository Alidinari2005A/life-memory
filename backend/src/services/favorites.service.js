import { db } from '../db/store.js';
import { HttpError } from '../lib/http-error.js';

export async function listFavorites(user) {
  const memories = await db.listMemoriesByUser(user.id);
  return memories.filter((memory) => memory.isFavorite);
}

export async function addFavorite(user, memoryId) {
  const memory = await db.setMemoryFavorite(memoryId, user.id, true);
  if (!memory) {
    throw new HttpError(404, 'Memory not found');
  }

  return memory;
}

export async function removeFavorite(user, memoryId) {
  const memory = await db.setMemoryFavorite(memoryId, user.id, false);
  if (!memory) {
    throw new HttpError(404, 'Memory not found');
  }

  return memory;
}
