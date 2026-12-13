import { db } from '../db/store.js';
import { HttpError } from '../lib/http-error.js';

export async function listFavorites(user, { page = 1, limit = 20 } = {}) {
  const all = (await db.listMemoriesByUser(user.id)).filter((memory) => memory.isFavorite);
  const start = (page - 1) * limit;
  return {
    memories: all.slice(start, start + limit),
    page,
    limit,
    total: all.length,
  };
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
