import { Router } from 'express';
import { deleteMedia, listMedia, uploadMedia } from '../controllers/media.controller.js';
import { validate } from '../middleware/validate.js';
import { mediaIdParamSchema, memoryIdParamSchema } from '@life-memory/shared';

// Mounted under /api/memories, after memoryRoutes, so that router's requireAuth
// has already authenticated the request. No second auth middleware needed.
const router = Router();

router.get('/:memoryId/media', validate(memoryIdParamSchema, 'params'), listMedia);
router.post('/:memoryId/media', validate(memoryIdParamSchema, 'params'), uploadMedia);
router.delete('/:memoryId/media/:mediaId', validate(mediaIdParamSchema, 'params'), deleteMedia);

export default router;
