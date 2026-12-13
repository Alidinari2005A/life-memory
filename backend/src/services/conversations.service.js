import { HttpError } from '../lib/http-error.js';

/**
 * Placeholder routes for the AI assistant (Epic 07). Conversations and messages
 * share the same shape as the Prisma models; the RAG logic lands in LM-260+.
 */
const notImplemented = (feature) => new HttpError(501, `${feature} is not implemented yet`);

export async function listConversations() {
  throw notImplemented('Listing conversations (LM-260)');
}

export async function createConversation() {
  throw notImplemented('Creating conversations (LM-260)');
}

export async function listMessages() {
  throw notImplemented('Reading messages (LM-260)');
}

export async function sendMessage() {
  throw notImplemented('Sending messages (LM-260)');
}
