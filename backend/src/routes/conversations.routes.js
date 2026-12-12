import { Router } from 'express';
import {
  createConversation,
  listConversations,
  listMessages,
  sendMessage,
} from '../controllers/conversations.controller.js';
import { requireAuth } from '../middleware/auth.js';

const router = Router();

router.use(requireAuth);

router.get('/', listConversations);
router.post('/', createConversation);
router.get('/:id/messages', listMessages);
router.post('/:id/messages', sendMessage);

export default router;
