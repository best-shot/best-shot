import { execFileSync } from 'node:child_process';
import { inspect } from 'node:util';

import chalk from 'chalk';

import { findConfig, mergeParams, type EnvConfig } from './lib.mjs';

export { prefix, variables } from './lib.mjs';
export type { EnvConfig, MergeParamsOptions, Prefixed, Variables } from './lib.mjs';

export function pretty(data: Record<string, unknown>): void {
  const empty = Object.keys(data).length === 0;

  if (!empty) {
    console.log(
      chalk.cyan('DEFINE/ENV'),
      inspect(data, {
        compact: false,
        colors: Boolean(chalk.level),
        breakLength: 80,
        depth: 20,
      }),
    );
  }
}

export interface GetEnvOptions {
  root: string;
  mode?: string;
  serve?: boolean;
  watch?: boolean;
  name?: string;
}

export interface EnvResult {
  filePath: string | undefined;
  envs: Record<string, unknown>;
}

export function getEnv({
  root,
  mode,
  serve,
  watch,
  name,
}: GetEnvOptions): EnvResult {
  const configFile = findConfig(root);
  const config = configFile === false ? undefined : configFile.config;
  const envs = mergeParams(
    { mode, serve, watch, name },
    config as EnvConfig | undefined,
  );

  return {
    filePath: configFile === false ? undefined : configFile.filePath,
    envs,
  };
}

export function getGitHash(): string {
  try {
    return (
      execFileSync('git', ['rev-parse', 'HEAD'], {
        encoding: 'utf8',
      }).trim() || 'noop'
    );
  } catch {
    return 'noop';
  }
}
