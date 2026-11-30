import { defineConfig } from 'tsdown';

export default defineConfig({
  target: 'node26',
  entry: ['src/index.mts'],
  format: 'esm',
  outDir: 'dist',
  dts: true,
});
