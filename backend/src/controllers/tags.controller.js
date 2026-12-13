import * as tagsService from '../services/tags.service.js';

export async function listTags(req, res) {
  const result = await tagsService.listTags(req.user, res.locals.query);
  res.json(result);
}

export async function createTag(req, res) {
  const tag = await tagsService.createTag(req.user, req.body);
  res.status(201).json({ tag });
}

export async function updateTag(req, res) {
  const tag = await tagsService.updateTag(req.user, req.params.id, req.body);
  res.json({ tag });
}

export async function deleteTag(req, res) {
  await tagsService.deleteTag(req.user, req.params.id);
  res.status(204).end();
}
