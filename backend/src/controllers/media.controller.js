import * as mediaService from '../services/media.service.js';

export async function listMedia(req, res) {
  const media = await mediaService.listMedia(req.user, req.params.memoryId);
  res.json({ media });
}

export async function uploadMedia(req, res) {
  const media = await mediaService.uploadMedia(req.user, req.params.memoryId, req.file);
  res.status(201).json({ media });
}

export async function deleteMedia(req, res) {
  await mediaService.deleteMedia(req.user, req.params.memoryId, req.params.mediaId);
  res.status(204).end();
}
