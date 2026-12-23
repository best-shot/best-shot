import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Script } from 'node:vm';

import { builtIn } from '@best-shot/core/built-in/index.mjs';
import { BestShot } from '@best-shot/core/index.mjs';
import test from 'ava';
import webpack from 'webpack';

test('Right presets enum', (t) => {
  const io = new BestShot();
  t.is(io.stack.size, builtIn.length);
});

test('Prevent React and Vue', async (t) => {
  await t.throwsAsync(
    async () => {
      await new BestShot().setup({ presets: ['vue', 'react'] });
    },
    {
      instanceOf: Error,
      message: "Don't use React and Vue at the same time",
    },
  );
});

test('More presets', async (t) => {
  const presets = ['babel', 'style', 'vue', 'web', 'asset'];

  const chain = await new BestShot().setup({ presets });

  const { rules } = chain.module;

  t.is(rules.has('babel'), true);
  t.is(rules.has('style'), true);
  t.is(rules.has('vue'), true);
  t.is(rules.has('image'), true);
  t.is(chain.toConfig().experiments.html, true);
  t.is(chain.plugins.has('html-pages'), true);
});

function getPlugins(chain) {
  return chain.module.rule('babel').uses.get('babel-loader').get('options')
    .plugins;
}

test('HTML entries are passed through untouched', async (t) => {
  const chain = await new BestShot().setup({
    presets: ['web'],
    config: { entry: { main: './src/index.html' } },
  });

  t.deepEqual(chain.entryPoints.get('main').values(), ['./src/index.html']);
});

test('Dev server progress style is injected only when serving', async (t) => {
  const served = await new BestShot().setup({
    presets: ['web'],
    watch: true,
    serve: true,
    config: { devServer: { port: 3000 } },
  });
  const built = await new BestShot().setup({ presets: ['web'] });

  t.deepEqual(served.plugins.get('html-pages').get('args'), [
    { devServerProgress: true },
  ]);
  t.deepEqual(built.plugins.get('html-pages').get('args'), [
    { devServerProgress: false },
  ]);
});

test('React compiler opt-in', async (t) => {
  const chain1 = await new BestShot().setup({
    presets: ['babel', 'react'],
    config: { react: { compiler: true } },
  });

  const [first] = getPlugins(chain1);

  t.is(Array.isArray(first) ? first[0] : first, 'babel-plugin-react-compiler');
  t.deepEqual(first[1], { target: '18' });

  const chain2 = await new BestShot().setup({ presets: ['babel', 'react'] });

  t.false(
    getPlugins(chain2).some((plugin) =>
      String(plugin).includes('babel-plugin-react-compiler'),
    ),
  );
});

test('Web defaults: resource hints and performance hints enabled', async (t) => {
  const chain = await new BestShot().setup({ presets: ['web'] });
  const config = chain.toConfig();

  // Webpack's own default is kept so ESM entries emit preload/modulepreload.
  t.false(Object.hasOwn(config.output, 'resourceHints'));
  t.is(config.performance.hints, 'stats');
});

test('importMeta uses the non-deprecated object form only for ESM output', async (t) => {
  const web = await new BestShot().setup();
  t.is(web.toConfig().module.parser.javascript.importMeta, true);
  t.false(
    Object.hasOwn(web.toConfig().module.parser.javascript, 'importMetaContext'),
  );

  const esm = await new BestShot().setup({
    config: { output: { module: true } },
  });
  t.deepEqual(esm.toConfig().module.parser.javascript.importMeta, {
    webpackContext: true,
  });

  const node = await new BestShot().setup({
    config: { target: 'node' },
  });
  t.is(node.toConfig().module.parser.javascript.importMeta, false);
  t.false(
    Object.hasOwn(
      node.toConfig().module.parser.javascript,
      'importMetaContext',
    ),
  );
});

test('classic script bundle has no native import.meta', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'best-shot-import-meta-'));
  const entry = join(dir, 'entry.js');
  const outputPath = join(dir, 'dist');

  try {
    await writeFile(
      entry,
      [
        'export const hot = import.meta.hot;',
        'export const watching = import.meta.env.WATCHING;',
        'export const ctx = import.meta.webpackContext("./", { recursive: false });',
      ].join('\n'),
    );

    const chain = await new BestShot().setup({ mode: 'development' });
    const config = {
      ...chain.toConfig(),
      entry,
      output: { ...chain.toConfig().output, path: outputPath },
      cache: false,
    };

    const stats = await new Promise((resolve, reject) => {
      webpack(config, (error, result) =>
        error ? reject(error) : resolve(result),
      );
    });

    t.false(stats.hasErrors(), stats.toString());

    const scripts = (await readdir(outputPath)).filter((file) =>
      file.endsWith('.js'),
    );
    t.true(scripts.length > 0);

    for (const file of scripts) {
      const code = await readFile(join(outputPath, file), 'utf8');
      t.notThrows(() => new Script(code), file);
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('output.html options pass through and merge with integrity', async (t) => {
  const html = {
    title: 'My App',
    csp: true,
    inline: 'script',
    manifest: { name: 'My App' },
    meta: { description: 'demo' },
    favicon: 'favicon.ico',
  };

  const dev = await new BestShot().setup({
    presets: ['web'],
    config: { output: { html } },
  });
  t.deepEqual(dev.toConfig().output.html, html);

  const prod = await new BestShot().setup({
    presets: ['web'],
    mode: 'production',
    config: { output: { html } },
  });
  t.deepEqual(prod.toConfig().output.html, { ...html, integrity: true });
});
