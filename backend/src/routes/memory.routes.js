import { Router } from 'express';
import {
  createMemory,
  deleteMemory,
  getMemory,
  listMemories,
  updateMemory,
} from '../controllers/memory.controller.js';
import { requireAuth } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { createMemorySchema, updateMemorySchema } from '@life-memory/shared';

const router = Router();

router.use(requireAuth);

router.get('/', listMemories);
router.post('/', validate(createMemorySchema), createMemory);

router.get('/:id', getMemory);
router.patch('/:id', validate(updateMemorySchema), updateMemory);
router.delete('/:id', deleteMemory);

export default router;
