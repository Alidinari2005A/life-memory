import { randomUUID } from 'node:crypto';
import { db } from '../db/store.js';
import { HttpError } from '../lib/http-error.js';

const now = () => new Date().toISOString();

export async function listCategories(user) {
  return db.listCategoriesByUser(user.id);
}

export async function createCategory(user, input) {
  if (await db.findCategoryByName(user.id, input.name)) {
    throw new HttpError(409, 'A category with that name already exists');
  }

  const timestamp = now();
  return db.createCategory({
    id: randomUUID(),
    userId: user.id,
    name: input.name,
    color: input.color ?? null,
    createdAt: timestamp,
    updatedAt: timestamp,
  });
}

export async function updateCategory(user, id, input) {
  if (input.name) {
    const existing = await db.findCategoryByName(user.id, input.name);
    if (existing && existing.id !== id) {
      throw new HttpError(409, 'A category with that name already exists');
    }
  }

  const category = await db.updateCategoryForUser(id, user.id, {
    ...input,
    updatedAt: now(),
  });
  if (!category) {
    throw new HttpError(404, 'Category not found');
  }

  return category;
}

export async function deleteCategory(user, id) {
  const deleted = await db.deleteCategoryForUser(id, user.id);
  if (!deleted) {
    throw new HttpError(404, 'Category not found');
  }

  return { deleted: true };
}
