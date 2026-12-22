/** OpenCode and Kilo Code take the last rule that matches, so the order of the keys decides. */

import { describe, expect, it } from 'vitest';
import { configSchema } from '../../../../src/config/core/schema.js';
import { generate } from '../../../../src/core/generate/engine.js';
import type { CanonicalFiles, Permissions } from '../../../../src/core/types.js';
import { parseJsoncObject } from '../../../../src/utils/text/jsonc-object.js';
import { useTempProject } from '../../../helpers/temp-project.js';
import { makeCanonical } from '../canonical-factory.js';

const project = useTempProject('am-perm-order-');

async function run(target: string, file: string, files: Partial<CanonicalFiles>): Promise<string> {
  const results = await generate({
    config: configSchema.parse({
      version: 1,
      targets: [target],
      features: ['permissions', 'ignore'],
    }),
    canonical: makeCanonical(files),
    projectRoot: project.root(),
  });
  expect(results.map(({ path }) => path)).toEqual([file]);
  project.write(file, results[0]!.content);
  return results[0]!.content;
}

const keysOf = (content: string, ...at: string[]): string[] => {
  let value: unknown = parseJsoncObject(content);
  for (const key of ['permission', ...at]) value = (value as Record<string, unknown>)[key];
  return Object.keys(value as object);
};

describe.each([
  ['opencode', 'opencode.json'],
  ['kilo-code', 'kilo.jsonc'],
])('%s permission order', (target, file) => {
  const permissions = (value: Permissions): Promise<string> =>
    run(target, file, { permissions: value });

  it('puts a new catch-all before the rules that are already there', async () => {
    await permissions({ allow: [], deny: ['webfetch'] });

    const content = await permissions({ allow: ['*'], deny: ['webfetch'] });

    expect(keysOf(content)).toEqual(['*', 'webfetch']);
    expect(await permissions({ allow: ['*'], deny: ['webfetch'] })).toBe(content);
  });

  it('moves our rule behind a catch-all the user added after it', async () => {
    project.write(file, '{ "permission": { "webfetch": "allow", /* mine */ "*": "ask" } }');

    const content = await permissions({ allow: [], deny: ['webfetch'] });

    expect(keysOf(content)).toEqual(['*', 'webfetch']);
    expect(content).toContain('/* mine */');
    expect(parseJsoncObject(content)?.permission).toEqual({ '*': 'ask', webfetch: 'deny' });
  });

  it('leaves the order of rules that are only the user’s', async () => {
    project.write(file, '{ "permission": { "bash": "allow", "*": "deny" } }');

    const content = await permissions({ allow: ['webfetch'], deny: [] });

    expect(keysOf(content)).toEqual(['bash', '*', 'webfetch']);
  });
});

it('opencode writes a new order of ignore patterns', async () => {
  const ignore = (...patterns: string[]): Promise<string> =>
    run('opencode', 'opencode.json', { ignore: patterns });
  const before = keysOf(await ignore('.env*', '!.env.local'), 'read');

  const after = keysOf(await ignore('!.env.local', '.env*'), 'read');

  expect(after).not.toEqual(before);
  expect([...after].sort()).toEqual([...before].sort());
});
