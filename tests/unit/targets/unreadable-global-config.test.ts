/** Kimi Code and Kiro merge their global config themselves; a file they cannot read is reported. */

import { describe, expect, it } from 'vitest';
import { configSchema } from '../../../src/config/core/schema.js';
import { generate } from '../../../src/core/generate/engine.js';
import type { Permissions } from '../../../src/core/types.js';
import { useTempProject } from '../../helpers/temp-project.js';
import { makeCanonical } from './canonical-factory.js';

const project = useTempProject('am-unreadable-global-');

describe.each([
  ['kimi-code', '.kimi-code/config.toml', '[providers.kimi\napi_key = "x"', 'is not valid TOML'],
  ['kiro', '.kiro/settings/permissions.yaml', '\tnot: [valid', 'is not valid YAML'],
  ['kiro', '.kiro/settings/permissions.yaml', '- a\n', 'does not hold a YAML map'],
])('%s %s', (target, file, broken, problem) => {
  const run = (permissions: Permissions): ReturnType<typeof generate> => {
    project.write(file, broken);
    return generate({
      config: configSchema.parse({ version: 1, targets: [target], features: ['permissions'] }),
      canonical: makeCanonical({ permissions }),
      projectRoot: project.root(),
      scope: 'global',
    });
  };

  it(`is skipped when it ${problem}`, async () => {
    expect(await run({ allow: [], deny: ['WebFetch'] })).toEqual([
      {
        target,
        path: file,
        content: '',
        status: 'skipped',
        skipReason: `${file} ${problem}, so agentsmesh left it as it is. Fix it, then generate again.`,
      },
    ]);
  });

  it('is not mentioned when there is nothing to write', async () => {
    expect(await run({ allow: [], deny: [] })).toEqual([]);
  });
});
