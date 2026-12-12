import { Router } from 'express';
import {
  createCategory,
  deleteCategory,
  listCategories,
  updateCategory,
} from '../controllers/categories.controller.js';
import { requireAuth } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { namedResourceSchema, updateNamedResourceSchema } from '@life-memory/shared';

const router = Router();

router.use(requireAuth);

router.get('/', listCategories);
router.post('/', validate(namedResourceSchema), createCategory);
router.patch('/:id', validate(updateNamedResourceSchema), updateCategory);
router.delete('/:id', deleteCategory);

export default router;
