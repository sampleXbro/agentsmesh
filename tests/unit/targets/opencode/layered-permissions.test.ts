import { afterEach, describe, expect, it, vi } from 'vitest';
import { parse } from 'yaml';
import { logger } from '../../../../src/utils/output/logger.js';
import { useTempProject } from '../../../helpers/temp-project.js';
import { importFromOpenCode } from '../../../../src/targets/opencode/importer.js';

describe('OpenCode imports the effective V1 permission map', () => {
  const project = useTempProject('am-opencode-layers-');
  const warn = vi.spyOn(logger, 'warn').mockImplementation(() => {});
  afterEach(() => warn.mockClear());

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

  const notImported = (files: string): string =>
    `OpenCode: "permission" in ${files} is one action for every tool. That has no canonical form, so it was not imported. List the tools by name in .agentsmesh/permissions.yaml.`;

  it.each(['allow', 'ask', 'deny'])(
    'a string `permission` is not imported as `*` (%s)',
    async (action) => {
      project.write('opencode.json', JSON.stringify({ permission: action }));
      project.write('.opencode/opencode.jsonc', JSON.stringify({ permission: action }));
      project.write('.agentsmesh/permissions.yaml', 'deny: [bash] # mine\n');
      expect(await importFromOpenCode(project.root())).toEqual([]);
      expect(project.read('.agentsmesh/permissions.yaml')).toBe('deny: [bash] # mine\n');
      expect(warn.mock.calls).toEqual([[notImported('opencode.json, .opencode/opencode.jsonc')]]);
    },
  );

  it('still imports the tools another layer names next to a string `permission`', async () => {
    project.write('opencode.json', '{"permission":"deny"}');
    project.write('opencode.jsonc', '{"permission":{"grep":"allow","read":{"*docs/*":"allow"}}}');
    await importFromOpenCode(project.root());
    expect(parse(project.read('.agentsmesh/permissions.yaml'))).toEqual({
      allow: ['grep'],
      ask: [],
      deny: [],
    });
    expect(project.read('.agentsmesh/ignore')).toBe('!docs/*\n');
    expect(warn.mock.calls).toEqual([[notImported('opencode.json')]]);
  });

  it('keeps a `*` tool the map names, because generate can write it', async () => {
    project.write('opencode.json', '{"permission":{"*":"ask","bash":"deny"}}');
    await importFromOpenCode(project.root());
    expect(parse(project.read('.agentsmesh/permissions.yaml'))).toEqual({
      allow: [],
      ask: ['*'],
      deny: ['bash'],
    });
    expect(warn).not.toHaveBeenCalled();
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
