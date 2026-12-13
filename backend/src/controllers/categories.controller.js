import * as categoriesService from '../services/categories.service.js';

export async function listCategories(req, res) {
  const result = await categoriesService.listCategories(req.user, res.locals.query);
  res.json(result);
}

export async function createCategory(req, res) {
  const category = await categoriesService.createCategory(req.user, req.body);
  res.status(201).json({ category });
}

export async function updateCategory(req, res) {
  const category = await categoriesService.updateCategory(req.user, req.params.id, req.body);
  res.json({ category });
}

export async function deleteCategory(req, res) {
  await categoriesService.deleteCategory(req.user, req.params.id);
  res.status(204).end();
}
