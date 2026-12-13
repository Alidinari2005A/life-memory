import { HttpError } from '../lib/http-error.js';

/**
 * Placeholder so the media routes exist before LM-245 adds Multer storage.
 * Throw 501 instead of pretending an upload worked.
 */
const notImplemented = (feature) => new HttpError(501, `${feature} is not implemented yet`);

export async function listMedia() {
  throw notImplemented('Listing memory media (LM-245)');
}

export async function uploadMedia() {
  throw notImplemented('Media upload (LM-245)');
}

export async function deleteMedia() {
  throw notImplemented('Media deletion (LM-245)');
}
