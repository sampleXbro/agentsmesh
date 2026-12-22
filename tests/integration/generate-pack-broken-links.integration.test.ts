/** A broken link in a pack is the author's to fix, so it warns for every tool and never stops the run. */

import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { configSchema } from '../../src/config/core/schema.js';
import { generate } from '../../src/core/generate/engine.js';
import { BUILTIN_TARGETS } from '../../src/targets/catalog/builtin-targets.js';
import type { CanonicalFiles } from '../../src/core/types.js';
import { useTempProject } from '../helpers/temp-project.js';
import { makeCanonical } from '../unit/targets/canonical-factory.js';

const project = useTempProject('am-pack-links-');
const BODY = 'Read [the guide](no-such-guide.md).';

/** One rule, command and agent with a broken link; `folder` is inside `.agentsmesh`. */
function canonicalFrom(folder: string): CanonicalFiles {
  const base = join(project.root(), '.agentsmesh');
  const third = { name: 'third', description: 'Third', body: BODY };
  const source = (kind: string): string => join(base, folder, kind, 'third.md');
  const rule = { targets: [], globs: [] };
  return makeCanonical({
    rules: [
      { ...rule, source: join(base, 'rules/_root.md'), root: true, description: '', body: 'Hi.' },
      { ...rule, source: source('rules'), root: false, description: 'Third', body: BODY },
    ],
    commands: [{ ...third, source: source('commands'), allowedTools: [] }],
    agents: [
      {
        ...third,
        source: source('agents'),
        tools: [],
        disallowedTools: [],
        model: '',
        permissionMode: '',
        maxTurns: 0,
        mcpServers: [],
        hooks: {},
        skills: [],
        memory: '',
      },
    ],
  });
}

function run(target: string, scope: 'project' | 'global', folder: string): Promise<unknown> {
  return generate({
    config: configSchema.parse({
      version: 1,
      targets: [target],
      features: ['rules', 'commands', 'agents'],
    }),
    canonical: canonicalFrom(folder),
    projectRoot: project.root(),
    scope,
  });
}

describe.each(['project', 'global'] as const)('broken links in %s scope', (scope) => {
  beforeEach(() => {
    vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  });
  afterEach(() => vi.restoreAllMocks());

  const targets = BUILTIN_TARGETS.filter((t) => scope === 'project' || t.globalSupport);
  it.each(targets.map(({ id }) => id))('%s: only warns for a pack', async (target) => {
    await expect(run(target, scope, 'packs/third-party')).resolves.toBeInstanceOf(Array);
  });
});

it('still stops the run for your own files', async () => {
  await expect(run('rovodev', 'project', '')).rejects.toThrow(
    '.rovodev/subagents/third.md (rovodev): "no-such-guide.md" → not found',
  );
});
