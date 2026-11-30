import { readConfig, type ConfigFile } from './read.mjs';

export interface Variables {
  [key: string]: string | Variables;
}

export function variables(object: Record<string, unknown>): Variables {
  return Object.fromEntries(
    Object.entries(object)
      .filter(([, value]) => value !== undefined)
      .map(([key, value]) => [
        key,
        typeof value === 'object'
          ? variables(value as Record<string, unknown>)
          : JSON.stringify(value),
      ]),
  ) as Variables;
}

export type Prefixed = Record<string, string | number | boolean>;

export function prefix(
  object: Record<string, string | number | boolean | undefined>,
): Prefixed {
  return Object.fromEntries(
    Object.entries(object).map(([key, value]) => [
      ['import.meta.env', key].filter(Boolean).join('.'),
      value,
    ]),
  ) as Prefixed;
}

function filterData(object: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(object).filter(([, value]) => value !== undefined),
  );
}

export function findConfig(rootPath: string): ConfigFile | false {
  return readConfig(rootPath, '.best-shot/env');
}

export interface EnvConfig {
  share?: Record<string, unknown>;
  production?: Record<string, unknown>;
  development?: Record<string, unknown>;
  watch?: Record<string, unknown>;
  serve?: Record<string, unknown>;
  [key: string]: unknown;
}

export interface MergeParamsOptions {
  mode?: string;
  watch?: boolean;
  serve?: boolean;
  name?: string;
}

export function mergeParams(
  { mode, watch: isWatch, serve: isServe, name }: MergeParamsOptions,
  config: EnvConfig = {},
): Record<string, unknown> {
  const { development, production, watch, serve, share } = config;
  const naming = config[String(name)] as Record<string, unknown> | undefined;

  return filterData({
    ...share,
    ...production,
    ...(mode === 'development' ? development : undefined),
    ...(isWatch || isServe ? watch : undefined),
    ...(isServe ? serve : undefined),
    ...naming,
  });
}
