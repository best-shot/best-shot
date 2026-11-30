import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { parse as tomlParse } from '@ltd/j-toml';
import { decode as iniParse } from 'ini';
import { parse as yamlParse } from 'yaml';

export interface ConfigFile<T = unknown> {
  filePath: string;
  config: T;
}

type Parser = (content: string) => unknown;

function tryReadFileWithParsers(
  base: string,
  name: string,
  ext: string,
  parser: Parser,
): ConfigFile | false {
  const filePath = resolve(base, `${name}${ext}`);

  try {
    const content = readFileSync(filePath, 'utf8');

    return {
      filePath,
      config: structuredClone(parser(content)),
    };
  } catch {
    return false;
  }
}

const candidates: ReadonlyArray<{ ext: string; parser: Parser }> = [
  { ext: '.toml', parser: (str) => tomlParse(str, { bigint: false }) },
  { ext: '.yaml', parser: yamlParse },
  { ext: '.yml', parser: yamlParse },
  { ext: '.ini', parser: (str) => iniParse(str) },
  { ext: '.json', parser: JSON.parse },
];

export function readConfig(base: string, name: string): ConfigFile | false {
  for (const { ext, parser } of candidates) {
    const result = tryReadFileWithParsers(base, name, ext, parser);

    if (result !== false) {
      return result;
    }
  }

  return false;
}
