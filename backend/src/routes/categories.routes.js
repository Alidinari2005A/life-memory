import { Router } from 'express';
import {
  createCategory,
  deleteCategory,
  listCategories,
  updateCategory,
} from '../controllers/categories.controller.js';
import { requireAuth } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import {
  idParamSchema,
  namedResourceSchema,
  paginationSchema,
  updateNamedResourceSchema,
} from '@life-memory/shared';

const router = Router();

router.use(requireAuth);

router.get('/', validate(paginationSchema, 'query'), listCategories);
router.post('/', validate(namedResourceSchema), createCategory);
router.patch('/:id', validate(idParamSchema, 'params'), validate(updateNamedResourceSchema), updateCategory);
router.delete('/:id', validate(idParamSchema, 'params'), deleteCategory);

export default router;
