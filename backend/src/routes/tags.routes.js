import { Router } from 'express';
import {
  createTag,
  deleteTag,
  listTags,
  updateTag,
} from '../controllers/tags.controller.js';
import { requireAuth } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { namedResourceSchema, updateNamedResourceSchema } from '@life-memory/shared';

const router = Router();

router.use(requireAuth);

router.get('/', listTags);
router.post('/', validate(namedResourceSchema), createTag);
router.patch('/:id', validate(updateNamedResourceSchema), updateTag);
router.delete('/:id', deleteTag);

export default router;
