import { constants, enableCompileCache } from 'node:module';

// Enable V8 compile caching before loading the CLI (and its dependencies).
// Keep this file free of static imports other than `node:module`, otherwise
// ESM hoisting would load them before the cache is enabled.
if (enableCompileCache) {
  try {
    const { status, directory } = enableCompileCache();

    // Child processes and workers start without the cache; the variable Node
    // reads at startup hands them the same directory.
    if (
      status === constants.compileCacheStatus.ENABLED &&
      process.env.NODE_COMPILE_CACHE === undefined
    ) {
      process.env.NODE_COMPILE_CACHE = directory;
    }
  } catch {
    // Ignore errors (e.g. read-only cache directory).
  }
}

const { create } = await import('./create.mjs');

create();
