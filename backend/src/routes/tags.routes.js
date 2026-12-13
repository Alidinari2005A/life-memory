import { Router } from 'express';
import {
  createTag,
  deleteTag,
  listTags,
  updateTag,
} from '../controllers/tags.controller.js';
import { requireAuth } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import {
  idParamSchema,
  paginationSchema,
  tagSchema,
  updateTagSchema,
} from '@life-memory/shared';

const router = Router();

router.use(requireAuth);

router.get('/', validate(paginationSchema, 'query'), listTags);
router.post('/', validate(tagSchema), createTag);
router.patch('/:id', validate(idParamSchema, 'params'), validate(updateTagSchema), updateTag);
router.delete('/:id', validate(idParamSchema, 'params'), deleteTag);

export default router;
