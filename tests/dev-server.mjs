import express from 'express';
import test from 'ava';

import { staticFile } from '../packages/dev-server/middleware/static-file/index.mjs';

test('staticFile serves only allowlisted files', async (t) => {
  const app = express();

  // Throws with express 5 if the route uses the old inline-regex syntax.
  app.use(staticFile());
  app.use((req, res) => res.status(404).end());

  const server = app.listen(0);
  await new Promise((resolve) => {
    server.once('listening', resolve);
  });

  const { port } = server.address();
  const base = `http://127.0.0.1:${port}/.best-shot/`;

  const get = (name) =>
    fetch(`${base}${name}`, { signal: AbortSignal.timeout(5000) });

  try {
    for (const name of ['404.svg', 'logo.svg', 'logo.png', 'style.css']) {
      const res = await get(name);
      t.is(res.status, 200, `${name} should be served`);
    }

    const res = await get('index.mjs');
    t.is(res.status, 404, 'non-allowlisted files should not be served');
  } finally {
    await new Promise((resolve) => {
      server.close(resolve);
    });
  }
});
