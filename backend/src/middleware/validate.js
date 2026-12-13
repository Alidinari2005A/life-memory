import { ZodError } from 'zod';

/**
 * Validate a request part with a schema from @life-memory/shared.
 * Usage: router.post('/auth/register', validate(registerSchema), controller.register);
 */
export function validate(schema, source = 'body') {
  return (req, res, next) => {
    try {
      const parsed = schema.parse(req[source]);
      // Express 5 exposes req.query as a getter, so keep parsed query values
      // on res.locals instead of trying to overwrite req.query.
      if (source === 'query') {
        res.locals.query = parsed;
      } else {
        req[source] = parsed;
      }
      next();
    } catch (error) {
      if (error instanceof ZodError) {
        return res.status(400).json({
          error: 'Validation failed',
          issues: error.issues.map(({ path, message }) => ({ field: path.join('.'), message })),
        });
      }
      next(error);
    }
  };
}
