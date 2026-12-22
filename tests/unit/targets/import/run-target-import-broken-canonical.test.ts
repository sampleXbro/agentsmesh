/** An import must not replace a canonical file it cannot parse: that would drop its rules. */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { useTempProject } from '../../../helpers/temp-project.js';
import { importFrom } from '../../../../src/public/engine.js';
import {
  registerTargetDescriptor,
  resetRegistry,
} from '../../../../src/targets/catalog/registry.js';
import type {
  TargetDescriptor,
  TargetLayoutScope,
} from '../../../../src/targets/catalog/target-descriptor.js';

const PERMISSIONS = '.agentsmesh/permissions.yaml';
const HOOKS = '.agentsmesh/hooks.yaml';
const MCP = '.agentsmesh/mcp.json';
const RULE = '.agentsmesh/rules/_root.md';
const BROKEN = 'deny:\n  - "Bash(rm:*)"\n  - "Bash(dd:*\n';

const project = useTempProject('am-import-broken-');
const richPlugin = async (): Promise<TargetDescriptor> => {
  const file = join(process.cwd(), 'tests/fixtures/plugins/rich-plugin/index.js');
  return ((await import(pathToFileURL(file).href)) as { descriptor: TargetDescriptor }).descriptor;
};

/** The reference plugin, with an importer that replaces permissions and hooks. */
async function registerPlugin(hooks?: 'none'): Promise<void> {
  const plugin = await richPlugin();
  registerTargetDescriptor({
    ...plugin,
    capabilities: { ...plugin.capabilities, ...(hooks ? { hooks } : {}) },
    generators: {
      ...plugin.generators,
      importFrom: async () => {
        project.write(PERMISSIONS, 'allow: [Read]\n');
        if (!hooks) project.write(HOOKS, '{}\n');
        return [];
      },
    },
  });
}

/** Native files of each tool, among them its permissions, hooks and a root rule. */
function writeNativeFiles(): void {
  const command = { type: 'command', command: 'guard' };
  const events = { PreToolUse: [{ matcher: 'Bash', hooks: [command] }] };
  const json = (path: string, value: unknown): void => project.write(path, JSON.stringify(value));
  project.write('AGENTS.md', '# Root\n');
  project.write('.factory/AGENTS.md', '# Root\n');
  project.write('CLAUDE.md', '# Root\n');
  project.write('.trae/user_rules/rules.md', '# Root\n');
  json('.factory/settings.json', { commandAllowlist: ['ls'] });
  json('.factory/hooks.json', events);
  json('.claude/settings.json', { permissions: { allow: ['Read'] }, hooks: events });
  json('.trae/hooks.json', { version: 1, hooks: events });
  json('.trae/permission/global.json', {
    resourceAuthorization: { filesystem: { readWrite: ['./src'] } },
  });
}

afterEach(() => {
  resetRegistry();
});

const TARGETS: ReadonlyArray<readonly [string, TargetLayoutScope]> = [
  ['factory-droid', 'project'],
  ['factory-droid', 'global'],
  ['trae', 'global'],
  ['claude-code', 'project'],
  ['rich-plugin', 'project'],
  ['rich-plugin', 'global'],
];

describe.each(TARGETS)('an import from %s in %s scope', (id, scope) => {
  it.each([PERMISSIONS, HOOKS, MCP])('stops when %s has a syntax error', async (file) => {
    await registerPlugin();
    writeNativeFiles();
    project.write(file, BROKEN);

    const path = `${project.root().replaceAll('\\', '/')}/${file}`;
    await expect(importFrom(id, { root: project.root(), scope })).rejects.toThrow(
      `Invalid canonical file ${path}: `,
    );

    expect(project.read(file)).toBe(BROKEN);
    for (const other of [PERMISSIONS, HOOKS, MCP, RULE].filter((name) => name !== file)) {
      expect(existsSync(join(project.root(), other))).toBe(false);
    }
  });
});

describe('an import from a tool without hooks', () => {
  it('does not mind a broken hooks.yaml, which it cannot replace', async () => {
    await registerPlugin('none');
    project.write(HOOKS, BROKEN);
    await importFrom('rich-plugin', { root: project.root() });
    expect(project.read(HOOKS)).toBe(BROKEN);
    expect(project.read(PERMISSIONS)).toBe('allow: [Read]\n');
  });
});
