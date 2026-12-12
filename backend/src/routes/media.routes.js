import { Router } from 'express';
import { deleteMedia, listMedia, uploadMedia } from '../controllers/media.controller.js';
import { requireAuth } from '../middleware/auth.js';

// Mounted under /api/memories so media always hangs off the memory it belongs to.
const router = Router();

router.use(requireAuth);

router.get('/:memoryId/media', listMedia);
router.post('/:memoryId/media', uploadMedia);
router.delete('/:memoryId/media/:mediaId', deleteMedia);

export default router;
