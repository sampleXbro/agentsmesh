import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { useTempProject } from '../../../helpers/temp-project.js';
import { importFromOpenCode } from '../../../../src/targets/opencode/importer.js';

describe('OpenCode imports the effective V1 permission map', () => {
  const project = useTempProject('am-opencode-layers-');

  it.each([
    ['project', 'opencode.jsonc', '.opencode/opencode.json'],
    ['global', '.config/opencode/opencode.json', '.config/opencode/opencode.jsonc'],
  ] as const)('combines disjoint tools and patterns in %s scope', async (scope, low, high) => {
    project.write(
      low,
      JSON.stringify({
        permission: {
          bash: 'deny',
          grep: 'allow',
          edit: 'ask',
          read: { '*': 'ask', '*.env': 'deny', '*docs/private/*': 'deny', '*docs/*': 'deny' },
        },
      }),
    );
    project.write(
      high,
      JSON.stringify({
        permission: {
          read: { '*docs/private/*': 'allow', '*docs/public/*': 'allow' },
          grep: 'ask',
        },
      }),
    );
    await importFromOpenCode(project.root(), { scope });
    expect(parse(project.read('.agentsmesh/permissions.yaml'))).toEqual({
      allow: [],
      ask: ['grep', 'edit', 'read'],
      deny: ['bash'],
    });
    // The overwritten pattern stays in its native slot, before the broader docs rule.
    expect(project.read('.agentsmesh/ignore').trim().split('\n')).toEqual([
      '.env',
      '!docs/private/*',
      'docs/*',
      '!docs/public/*',
    ]);
  });

  it('replaces a rule when its shape changes, and respects a late catch-all', async () => {
    project.write(
      'opencode.json',
      JSON.stringify({
        permission: { read: 'deny', edit: { '*old.md': 'allow' }, bash: 'ask' },
      }),
    );
    project.write(
      'opencode.jsonc',
      JSON.stringify({
        permission: {
          read: { '*before.md': 'allow', '*': 'deny', '*after.md': 'allow' },
          edit: 'deny',
        },
      }),
    );
    await importFromOpenCode(project.root());
    expect(parse(project.read('.agentsmesh/permissions.yaml'))).toEqual({
      allow: [],
      ask: ['bash'],
      deny: ['read', 'edit'],
    });
    expect(project.read('.agentsmesh/ignore')).toBe('!after.md\n');
  });

  it('normalizes a legacy scalar action without inventing blanket exceptions', async () => {
    project.write('opencode.json', '{"permission":"deny"}');
    project.write('opencode.jsonc', '{"permission":{"read":{"*docs/*":"allow"}}}');
    await importFromOpenCode(project.root());
    expect(parse(project.read('.agentsmesh/permissions.yaml'))).toEqual({
      allow: [],
      ask: [],
      deny: ['*'],
    });
    expect(project.read('.agentsmesh/ignore')).toBe('!docs/*\n');
  });

  it('does not replace canonical files from a legacy map shadowed by a native V2 policy', async () => {
    project.write('opencode.json', '{"permissions":[]}');
    project.write('opencode.jsonc', '{"permission":{"read":{"*":"allow","*tmp/*":"deny"}}}');
    project.write('.agentsmesh/ignore', 'existing.md\n');
    project.write('.agentsmesh/permissions.yaml', 'deny: [bash]\n');
    expect(await importFromOpenCode(project.root())).toEqual([]);
    expect(project.read('.agentsmesh/ignore')).toBe('existing.md\n');
    expect(project.read('.agentsmesh/permissions.yaml')).toBe('deny: [bash]\n');
  });
});
