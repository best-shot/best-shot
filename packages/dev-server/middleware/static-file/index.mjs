import { Router } from 'express';

const router = Router({ strict: true });

const files = new Set(['404.svg', 'logo.svg', 'logo.png', 'style.css']);

export function staticFile() {
  router.get('/.best-shot/:name', ({ params: { name } }, res, next) => {
    if (!files.has(name)) {
      next();
      return;
    }

    res.sendFile(name, { root: import.meta.dirname });
  });

  return router;
}
