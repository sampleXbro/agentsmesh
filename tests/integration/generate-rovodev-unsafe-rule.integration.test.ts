/** One rule agentsmesh cannot edit safely costs one file, not the whole run. */

import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { configSchema } from '../../src/config/core/schema.js';
import { generate } from '../../src/core/generate/engine.js';
import { useTempProject } from '../helpers/temp-project.js';
import { makeCanonical } from '../unit/targets/canonical-factory.js';

const project = useTempProject('am-rovo-unsafe-');
const FILE = '.rovodev/config.yml';

it.each([
  ['commands that are not a list', 'toolPermissions:\n  bash:\n    commands: {}\n'],
  [
    'a permission behind an alias',
    'x: &p allow\ntoolPermissions:\n  bash:\n    commands:\n      - command: ^rm(?:\\s+.*)?$\n        permission: *p\n',
  ],
])('skips only the Rovo Dev config for %s', async (_name, text) => {
  project.write(FILE, text);

  const results = await generate({
    config: configSchema.parse({
      version: 1,
      targets: ['claude-code', 'rovodev'],
      features: ['permissions'],
    }),
    canonical: makeCanonical({ permissions: { allow: [], deny: ['Bash(rm:*)'] } }),
    projectRoot: project.root(),
    scope: 'global',
  });

  expect(results.map(({ path, status }) => [path, status])).toEqual([
    ['.claude/settings.json', 'created'],
    [FILE, 'skipped'],
  ]);
  expect(results[1]!.skipReason).toMatch(/\.rovodev\/config\.yml/);
  expect(existsSync(join(project.root(), '.claude/settings.json'))).toBe(false);
});
