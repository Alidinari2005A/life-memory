import * as favoritesService from '../services/favorites.service.js';

export async function listFavorites(req, res) {
  const result = await favoritesService.listFavorites(req.user, res.locals.query);
  res.json(result);
}

export async function addFavorite(req, res) {
  const memory = await favoritesService.addFavorite(req.user, req.params.memoryId);
  res.json({ memory });
}

export async function removeFavorite(req, res) {
  const memory = await favoritesService.removeFavorite(req.user, req.params.memoryId);
  res.json({ memory });
}
