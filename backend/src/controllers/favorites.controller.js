import * as favoritesService from '../services/favorites.service.js';

export async function listFavorites(req, res) {
  const memories = await favoritesService.listFavorites(req.user);
  res.json({ memories });
}

export async function addFavorite(req, res) {
  const memory = await favoritesService.addFavorite(req.user, req.params.memoryId);
  res.json({ memory });
}

export async function removeFavorite(req, res) {
  const memory = await favoritesService.removeFavorite(req.user, req.params.memoryId);
  res.json({ memory });
}
