import * as conversationsService from '../services/conversations.service.js';

export async function listConversations(req, res) {
  const conversations = await conversationsService.listConversations(req.user);
  res.json({ conversations });
}

export async function createConversation(req, res) {
  const conversation = await conversationsService.createConversation(req.user, req.body);
  res.status(201).json({ conversation });
}

export async function listMessages(req, res) {
  const messages = await conversationsService.listMessages(req.user, req.params.id);
  res.json({ messages });
}

export async function sendMessage(req, res) {
  const { message, reply } = await conversationsService.sendMessage(
    req.user,
    req.params.id,
    req.body,
  );
  res.status(201).json({ message, reply });
}
