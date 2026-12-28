import { createHash } from 'node:crypto';

function css([input]) {
  return input;
}

// Older dev servers rendered a <wds-progress> element; webpack-dev-server 6
// hosts its rebuild indicator in a shadow root on this element instead. Keep
// both translucent and click-through so the badge never blocks the page.
const DEV_SERVER_PROGRESS_STYLE = css`
  wds-progress {
    opacity: 0.5;
    pointer-events: none;
  }
  #webpack-dev-middleware-building-indicator {
    opacity: 0.5;
  }
`;

function injectStyle(html, style) {
  const tag = `<style>${style}</style>`;
  const closing = /<\/head>|<\/body>/i.exec(html)?.[0];
  return closing
    ? html.replace(closing, () => `${tag}\n${closing}`)
    : `${tag}\n${html}`;
}

class HtmlPagePlugin {
  constructor({ devServerProgress = false } = {}) {
    this.devServerProgress = devServerProgress;
  }

  apply(compiler) {
    // Use the compiler's own webpack instance: pnpm may install multiple
    // webpack copies, and hooks are instance-scoped WeakMaps.
    const { HtmlModulesPlugin } = compiler.webpack.html;

    compiler.hooks.compilation.tap('HtmlPagePlugin', (compilation) => {
      const hooks = HtmlModulesPlugin.getCompilationHooks(compilation);

      hooks.transformHtml.tapPromise('HtmlPagePlugin', async (html) =>
        this.devServerProgress
          ? injectStyle(html, DEV_SERVER_PROGRESS_STYLE)
          : html,
      );
    });
  }
}

const PLUGIN_NAME = 'RuntimeIntegrityPlugin';
const HASH_FUNC = 'sha384';
// Same length as `sha384-<64 base64 chars>` so swapping a placeholder for the
// final digest never shifts offsets in the runtime source.
const PLACEHOLDER_PREFIX = '*-*-*-CHUNK-SRI-HASH-';

function sriDigest(source) {
  return `${HASH_FUNC}-${createHash(HASH_FUNC).update(source).digest('base64')}`;
}

function makePlaceholder(id) {
  return sriDigest(`${PLACEHOLDER_PREFIX}${id}`);
}

function getJsFile(chunk) {
  return [...chunk.files].find((file) => /\.m?js$/i.test(file));
}

function getChunkAssets(compilation, assets) {
  return [...compilation.chunks]
    .filter((chunk) => chunk.id !== null && chunk.id !== undefined)
    .map((chunk) => ({ id: String(chunk.id), file: getJsFile(chunk) }))
    .filter(({ file }) => file && Object.hasOwn(assets, file));
}

function replaceInAssets(compiler, compilation, assets, from, to) {
  if (!from || from === to) return;
  const { ReplaceSource } = compiler.webpack.sources;

  for (const [name, asset] of Object.entries(assets)) {
    const source = asset.source();
    if (typeof source === 'string' && source.includes(from)) {
      const replaced = new ReplaceSource(asset, name);
      let index = source.indexOf(from);
      while (index !== -1) {
        replaced.replace(index, index + from.length - 1, to);
        index = source.indexOf(from, index + from.length);
      }
      compilation.updateAsset(name, replaced);
    }
  }
}

function addIntegrity(compilation, assets, file, integrity) {
  const asset = assets[file];
  if (!asset) return;

  compilation.updateAsset(file, asset, (info) => {
    if (!info) return undefined;
    const current = info.contenthash;
    const list = Array.isArray(current) ? current : current ? [current] : [];
    return list.includes(integrity)
      ? info
      : { ...info, contenthash: [...list, integrity] };
  });
}

// webpack's native `output.html.integrity` only covers static tags. Dynamic
// chunks need `__webpack_require__.sriHashes` in the runtime. Compute those
// digests from the JS asset of each chunk and cooperate with
// `RealContentHashPlugin` so they always match the final emitted bytes.
class RuntimeIntegrityPlugin {
  apply(compiler) {
    const { Compilation, RuntimeGlobals, Template } = compiler.webpack;
    const crossOrigin =
      compiler.options.output.crossOriginLoading || 'anonymous';

    compiler.hooks.thisCompilation.tap(
      { name: PLUGIN_NAME, stage: -10000 },
      (compilation) => {
        const integrityByChunkId = new Map();
        const chunkIdByIntegrity = new Map();
        const { mainTemplate } = compilation;

        mainTemplate.hooks.localVars.tap(PLUGIN_NAME, (source, chunk) => {
          const included = chunk.getChunkMaps(false).hash;
          const ids = Object.keys(included);
          if (ids.length === 0) return source;

          const hashes = {};
          for (const id of ids) {
            const placeholder = makePlaceholder(id);
            hashes[id] = placeholder;
            integrityByChunkId.set(id, placeholder);
            chunkIdByIntegrity.set(placeholder, id);
          }

          return Template.asString([
            source,
            `${RuntimeGlobals.require}.sriHashes = ${JSON.stringify(hashes)};`,
          ]);
        });

        mainTemplate.hooks.jsonpScript.tap(PLUGIN_NAME, (source) =>
          Template.asString([
            source,
            `if (${RuntimeGlobals.require}.sriHashes[chunkId]) script.integrity = ${RuntimeGlobals.require}.sriHashes[chunkId];`,
            `script.crossOrigin = ${JSON.stringify(crossOrigin)};`,
          ]),
        );

        // Only JS preloads share the map's JS digests; CSS preload links are
        // for a different asset and must not receive a JS integrity attribute.
        mainTemplate.hooks.linkPreload.tap(PLUGIN_NAME, (source) =>
          source.includes('link.as = "style"')
            ? source
            : Template.asString([
                source,
                `if (${RuntimeGlobals.require}.sriHashes[chunkId]) link.integrity = ${RuntimeGlobals.require}.sriHashes[chunkId];`,
                `link.crossOrigin = ${JSON.stringify(crossOrigin)};`,
              ]),
        );

        // `RealContentHashPlugin` may rewrite asset content and rename files
        // after the runtime hashes were filled in. Hand it the recomputed
        // integrity for any digest that appears in `assetInfo.contenthash`.
        compiler.webpack.optimize.RealContentHashPlugin.getCompilationHooks(
          compilation,
        ).updateHash.tap(PLUGIN_NAME, (content, oldHash) => {
          const id = chunkIdByIntegrity.get(oldHash);
          if (id === undefined || !content[0]) return undefined;

          const integrity = sriDigest(content[0]);
          chunkIdByIntegrity.delete(oldHash);
          chunkIdByIntegrity.set(integrity, id);
          integrityByChunkId.set(id, integrity);
          return integrity;
        });

        compilation.hooks.processAssets.tap(
          {
            name: PLUGIN_NAME,
            stage: Compilation.PROCESS_ASSETS_STAGE_OPTIMIZE_INLINE,
          },
          (assets) => {
            for (const { id, file } of getChunkAssets(compilation, assets)) {
              const integrity = sriDigest(assets[file].source());
              const previous = integrityByChunkId.get(id);
              if (previous) chunkIdByIntegrity.delete(previous);
              integrityByChunkId.set(id, integrity);
              chunkIdByIntegrity.set(integrity, id);
              replaceInAssets(
                compiler,
                compilation,
                assets,
                previous,
                integrity,
              );
              addIntegrity(compilation, assets, file, integrity);
            }
          },
        );

        // Final guarantee: after `RealContentHashPlugin` has settled every
        // asset's name and bytes, each sriHashes entry must equal the digest of
        // that chunk's final JS. Runs before `HtmlModulesPlugin` resolves HTML
        // integrity sentinels so the page sees these same bytes. User plugins
        // register before webpack's internal taps at this stage, so avoid
        // `before`, which would also reorder HtmlModulesPlugin's PRE_PROCESS.
        compilation.hooks.processAssets.tapPromise(
          {
            name: PLUGIN_NAME,
            stage: Compilation.PROCESS_ASSETS_STAGE_OPTIMIZE_HASH + 1,
          },
          async (assets) => {
            for (const { id, file } of getChunkAssets(compilation, assets)) {
              const integrity = sriDigest(assets[file].source());
              const previous = integrityByChunkId.get(id);
              if (previous !== integrity) {
                if (previous) chunkIdByIntegrity.delete(previous);
                integrityByChunkId.set(id, integrity);
                chunkIdByIntegrity.set(integrity, id);
                replaceInAssets(
                  compiler,
                  compilation,
                  assets,
                  previous || makePlaceholder(id),
                  integrity,
                );
              }
            }
          },
        );
      },
    );
  }
}

export async function setHtml(chain) {
  const mode = chain.get('mode');

  // Native HTML is stable since webpack 5.109. `true` also disables the
  // fallback to a user loader when both could handle .html resources.
  chain.experiments.set('html', true);
  // Leave `output.resourceHints` at webpack's default: for ESM output it
  // emits preload/modulepreload hints so dynamic imports don't waterfall.
  // `[name]` resolves to the basename of the HTML source file.
  chain.output.set('htmlFilename', '[name].html');

  // Dev server renders a rebuild progress badge over the page. Inject its
  // styling into every HTML page so it stays translucent and click-through.
  const isServed = chain.devServer.entries() !== undefined;
  chain
    .plugin('html-pages')
    .use(HtmlPagePlugin, [{ devServerProgress: isServed }]);

  if (mode !== 'production') return;

  // webpack's built-in minimizer handles HTML via `htmlMinify`; configure it
  // through minimizeOptions instead of registering a separate minimizer.
  chain.optimization.set('minimizeOptions', {
    ...chain.optimization.get('minimizeOptions'),
    html: {
      collapseWhitespace: true,
      comments: false,
      removeEmptyAttributes: true,
      removeRedundantAttributes: true,
    },
  });

  const currentHtml = chain.output.get('html');
  const htmlOptions = typeof currentHtml === 'object' && currentHtml;
  const integrity = htmlOptions?.integrity ?? true;

  if (integrity !== false) {
    chain.output.crossOriginLoading('anonymous');
    // Native HTML integrity only covers static tags. The plugin adds runtime
    // SRI hashes for chunks loaded on demand via dynamic import().
    chain.plugin('subresource-integrity').use(RuntimeIntegrityPlugin);
  }

  chain.output.set('html', {
    ...htmlOptions,
    integrity,
  });
}
