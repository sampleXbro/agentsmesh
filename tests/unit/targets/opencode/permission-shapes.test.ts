/** Canonical permissions meet a `permission` or `permissions` the user already has. */

import { describe, expect, it } from 'vitest';
import { configSchema } from '../../../../src/config/core/schema.js';
import { generate } from '../../../../src/core/generate/engine.js';
import type { GenerateResult } from '../../../../src/core/types.js';
import { useTempProject } from '../../../helpers/temp-project.js';
import { makeCanonical } from '../canonical-factory.js';

const project = useTempProject('am-oc-shapes-');

async function generated(existing: unknown): Promise<GenerateResult> {
  project.write('opencode.json', JSON.stringify(existing));
  const config = configSchema.parse({
    version: 1,
    targets: ['opencode'],
    features: ['permissions'],
  });
  const canonical = makeCanonical({ permissions: { allow: ['Read'], deny: ['WebFetch'] } });
  const results = await generate({ config, canonical, projectRoot: project.root() });
  expect(results.map(({ path }) => path)).toEqual(['opencode.json']);
  return results[0]!;
}

describe('opencode permission shapes', () => {
  it('keeps a bare action as the fallback and still writes the canonical deny', async () => {
    const result = await generated({ permission: 'allow' });

    // The last match wins in OpenCode, so the fallback has to come first.
    expect(JSON.stringify(JSON.parse(result.content))).toBe(
      '{"permission":{"*":"allow","Read":"allow","WebFetch":"deny"}}',
    );
    expect(result.notices).toBeUndefined();
  });

  it('leaves an ordered V2 list alone and says that canonical permissions are missing', async () => {
    const existing = { permissions: [{ action: 'shell', resource: '*', effect: 'ask' }] };

    const result = await generated(existing);

    expect(JSON.parse(result.content)).toEqual(existing);
    expect(result.status).toBe('unchanged');
    expect(result.notices).toEqual([
      'opencode.json has its own ordered "permissions" list, so agentsmesh did not add the canonical permission and ignore rules. Add them to that list yourself.',
    ]);
  });
});
