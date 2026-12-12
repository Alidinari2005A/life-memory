import { z } from 'zod';

const title = z.string().trim().min(1, 'Title is required').max(150);
const description = z.string().trim().max(5000).optional();
const id = z.string().trim().min(1);

/** POST /api/memories */
export const createMemorySchema = z
  .object({
    title,
    description,
    date: z.coerce.date().optional(),
    location: z.string().trim().max(150).optional(),
    categoryId: id.optional(),
    tagIds: z.array(id).max(20).optional(),
    isFavorite: z.boolean().optional(),
  })
  .strict();

/** PATCH /api/memories/:id */
export const updateMemorySchema = createMemorySchema.partial();

/** GET /api/memories pagination query */
export const paginationSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

/** POST /api/categories and POST /api/tags */
export const namedResourceSchema = z
  .object({
    name: z.string().trim().min(1, 'Name is required').max(80),
    color: z
      .string()
      .regex(/^#[0-9a-fA-F]{6}$/, 'Color must be a hex value like #3b82f6')
      .optional(),
  })
  .strict();

/** PATCH /api/categories/:id and PATCH /api/tags/:id */
export const updateNamedResourceSchema = namedResourceSchema
  .partial()
  .refine((value) => Object.keys(value).length > 0, {
    message: 'Provide at least one field to update',
  });
