import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Tiny file-backed store used until Epic 02 (PostgreSQL + pgvector) lands.
 * It exposes the same async shape a real repository will have, so services do
 * not need to change when the database is introduced.
 *
 * Override the location with STORE_FILE=/absolute/path/db.json.
 */
const here = dirname(fileURLToPath(import.meta.url));
const storeFile = process.env.STORE_FILE
  ? resolve(process.env.STORE_FILE)
  : resolve(here, '../../data/db.json');

let cache = null;
let loading = null;
let writeQueue = Promise.resolve();

const emptyState = () => ({ users: [], memories: [], categories: [], tags: [] });

async function load() {
  if (cache) return cache;

  // Concurrent first reads must share one in-flight load. Otherwise each one
  // replaces `cache` with a fresh object and writes applied to the old object
  // are silently lost.
  if (!loading) {
    loading = (async () => {
      try {
        cache = JSON.parse(await readFile(storeFile, 'utf8'));
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
        cache = emptyState();
      }

      cache.users ??= [];
      cache.memories ??= [];
      cache.categories ??= [];
      cache.tags ??= [];
      return cache;
    })();
  }

  try {
    return await loading;
  } finally {
    loading = null;
  }
}

/** Case-insensitive name check used by the API's unique-name contract. */
function nameTaken(items, userId, name, exceptId) {
  const needle = name.toLowerCase();
  return items.some(
    (item) =>
      item.userId === userId && item.id !== exceptId && item.name.toLowerCase() === needle,
  );
}

async function persist() {
  await mkdir(dirname(storeFile), { recursive: true });
  const tmp = `${storeFile}.tmp`;
  await writeFile(tmp, JSON.stringify(cache, null, 2), 'utf8');
  await rename(tmp, storeFile);
}

/** Serialize writes so concurrent requests cannot clobber each other. */
function mutate(change) {
  writeQueue = writeQueue
    .catch(() => {})
    .then(async () => {
      await load();
      const result = change(cache);
      await persist();
      return result;
    });
  return writeQueue;
}

async function read(select) {
  await load();
  return select(cache);
}

function insertUser(state, user) {
  state.users.push(user);
  return user;
}

export const db = {
  findUserByEmail(email) {
    return read((state) => state.users.find((user) => user.email === email) ?? null);
  },

  findUserById(id) {
    return read((state) => state.users.find((user) => user.id === id) ?? null);
  },

  createUser(user) {
    return mutate((state) => insertUser(state, user));
  },

  updateUser(id, patch) {
    return mutate((state) => {
      const user = state.users.find((item) => item.id === id);
      if (!user) return null;
      Object.assign(user, patch);
      return user;
    });
  },

  deleteUser(id) {
    return mutate((state) => {
      const index = state.users.findIndex((user) => user.id === id);
      if (index === -1) return false;
      state.users.splice(index, 1);
      state.memories = state.memories.filter((memory) => memory.userId !== id);
      return true;
    });
  },

  createMemory(memory) {
    return mutate((state) => {
      state.memories.push(memory);
      return memory;
    });
  },

  findMemoryById(id) {
    return read((state) => state.memories.find((memory) => memory.id === id) ?? null);
  },

  updateMemory(id, userId, patch) {
    // Ownership is checked inside the serialized write, not in a separate read,
    // so the row cannot disappear (or change owner) between check and write.
    return mutate((state) => {
      const memory = state.memories.find(
        (item) => item.id === id && item.userId === userId,
      );
      if (!memory) return null;
      Object.assign(memory, patch);
      return memory;
    });
  },

  deleteMemory(id, userId) {
    return mutate((state) => {
      const index = state.memories.findIndex(
        (memory) => memory.id === id && memory.userId === userId,
      );
      if (index === -1) return false;
      state.memories.splice(index, 1);
      return true;
    });
  },

  findCategoryForUser(id, userId) {
    return read(
      (state) =>
        state.categories.find(
          (category) => category.id === id && category.userId === userId,
        ) ?? null,
    );
  },

  findTagForUser(id, userId) {
    return read(
      (state) => state.tags.find((tag) => tag.id === id && tag.userId === userId) ?? null,
    );
  },

  listMemoriesByUser(userId) {
    return read((state) =>
      state.memories
        .filter((memory) => memory.userId === userId)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    );
  },

  countMemoriesByUser(userId) {
    return read((state) => state.memories.filter((memory) => memory.userId === userId).length);
  },
};

/** Shape a user record for responses, never exposing the password hash. */
export function publicUser(user) {
  if (!user) return null;
  return {
    id: user.id,
    email: user.email,
    displayName: user.displayName,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
  };
}
