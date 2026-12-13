import { Router } from 'express';
import {
  addFavorite,
  listFavorites,
  removeFavorite,
} from '../controllers/favorites.controller.js';
import { requireAuth } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { memoryIdParamSchema, paginationSchema } from '@life-memory/shared';

const router = Router();

router.use(requireAuth);

router.get('/', validate(paginationSchema, 'query'), listFavorites);
router.put('/:memoryId', validate(memoryIdParamSchema, 'params'), addFavorite);
router.delete('/:memoryId', validate(memoryIdParamSchema, 'params'), removeFavorite);

export default router;
