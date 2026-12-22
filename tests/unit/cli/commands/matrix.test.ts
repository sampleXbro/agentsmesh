/**
 * Unit tests for agentsmesh matrix command.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { cpSync, mkdirSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { runMatrix } from '../../../../src/cli/commands/matrix.js';
import { resetRegistry } from '../../../../src/targets/catalog/registry.js';

const TEST_DIR = mkdtempSync(join(tmpdir(), 'am-matrix-cmd-'));

function setupProject(): void {
  mkdirSync(TEST_DIR, { recursive: true });
  writeFileSync(
    join(TEST_DIR, 'agentsmesh.yaml'),
    `version: 1
targets: [claude-code, cursor]
features: [rules]
`,
  );
  mkdirSync(join(TEST_DIR, '.agentsmesh', 'rules'), { recursive: true });
  writeFileSync(
    join(TEST_DIR, '.agentsmesh', 'rules', '_root.md'),
    `---
root: true
description: "Project rules"
---
# Rules
- Use TypeScript
`,
  );
}

beforeEach(() => setupProject());
afterEach(() => {
  vi.unstubAllEnvs();
  resetRegistry();
  rmSync(TEST_DIR, { recursive: true, force: true });
  rmSync(`${TEST_DIR}-workspace`, { recursive: true, force: true });
});

describe('runMatrix', () => {
  it('returns structured data with targets and features', async () => {
    const result = await runMatrix({}, TEST_DIR);

    expect(result.exitCode).toBe(0);
    expect(result.data.targets).toContain('claude-code');
    expect(result.data.targets).toContain('cursor');
    expect(result.data.features.length).toBeGreaterThan(0);
    expect(result.data.features[0]).toHaveProperty('name');
    expect(result.data.features[0]).toHaveProperty('support');
  });

  it('includes rules feature in structured output', async () => {
    const result = await runMatrix({}, TEST_DIR);

    const rulesFeature = result.data.features.find((f) => f.name === 'rules');
    expect(rulesFeature).toBeDefined();
    expect(rulesFeature!.support).toHaveProperty('claude-code');
    expect(rulesFeature!.support).toHaveProperty('cursor');
  });

  it('respects --targets filter', async () => {
    const result = await runMatrix({ targets: 'claude-code' }, TEST_DIR);

    expect(result.exitCode).toBe(0);
    expect(result.data.targets).toEqual(['claude-code']);
    expect(result.data.features[0]?.support).toEqual({ 'claude-code': 'native' });
  });

  it('rejects unknown targets instead of printing an empty column', async () => {
    await expect(runMatrix({ targets: 'cursor,typo' }, TEST_DIR)).rejects.toThrow(
      new Error('Unknown target(s) in --targets: typo. Available: claude-code, cursor'),
    );
  });

  it('rejects a real target that this project does not use', async () => {
    await expect(runMatrix({ targets: 'windsurf' }, TEST_DIR)).rejects.toThrow(
      new Error('Unknown target(s) in --targets: windsurf. Available: claude-code, cursor'),
    );
  });

  it('shows every configured target when --targets has no value', async () => {
    const all = await runMatrix({}, TEST_DIR);
    expect(all.data.targets).toEqual(['claude-code', 'cursor']);
    expect(await runMatrix({ targets: '' }, TEST_DIR)).toEqual(all);
    expect(await runMatrix({ targets: true }, TEST_DIR)).toEqual(all);
  });

  describe('with a plugin target', () => {
    beforeEach(() => {
      const plugin = join(TEST_DIR, 'plugin');
      cpSync(join(process.cwd(), 'tests/fixtures/plugins/rich-plugin'), plugin, {
        recursive: true,
      });
      writeFileSync(
        join(TEST_DIR, 'agentsmesh.yaml'),
        `version: 1
targets: [claude-code]
features: [rules]
plugins:
  - id: rich-plugin
    source: ${pathToFileURL(join(plugin, 'index.js')).href}
pluginTargets: [rich-plugin]
`,
      );
    });

    it('lists it after the builtin targets', async () => {
      const { data } = await runMatrix({}, TEST_DIR);
      expect(data.targets).toEqual(['claude-code', 'rich-plugin']);
      expect(data.features).toEqual([
        { name: 'rules', support: { 'claude-code': 'native', 'rich-plugin': 'native' } },
      ]);
    });

    it('accepts its id in --targets and offers it for a wrong one', async () => {
      const { data } = await runMatrix({ targets: 'rich-plugin' }, TEST_DIR);
      expect(data.targets).toEqual(['rich-plugin']);
      expect(data.features).toEqual([{ name: 'rules', support: { 'rich-plugin': 'native' } }]);
      await expect(runMatrix({ targets: 'typo' }, TEST_DIR)).rejects.toThrow(
        new Error('Unknown target(s) in --targets: typo. Available: claude-code, rich-plugin'),
      );
    });
  });

  it('returns empty features when features list is empty', async () => {
    writeFileSync(
      join(TEST_DIR, 'agentsmesh.yaml'),
      `version: 1\ntargets: [claude-code]\nfeatures: []\n`,
    );

    const result = await runMatrix({}, TEST_DIR);

    expect(result.exitCode).toBe(0);
    expect(result.data.features).toEqual([]);
  });

  it('throws when not initialized (no config)', async () => {
    rmSync(join(TEST_DIR, 'agentsmesh.yaml'));
    await expect(runMatrix({}, TEST_DIR)).rejects.toThrow(/agentsmesh\.yaml/);
  });

  it('returns matrix for canonical home config when --global is set', async () => {
    vi.stubEnv('HOME', TEST_DIR);
    vi.stubEnv('USERPROFILE', TEST_DIR);
    const workspace = `${TEST_DIR}-workspace`;
    rmSync(workspace, { recursive: true, force: true });
    mkdirSync(workspace, { recursive: true });

    mkdirSync(join(TEST_DIR, '.agentsmesh', 'rules'), { recursive: true });
    writeFileSync(
      join(TEST_DIR, '.agentsmesh', 'agentsmesh.yaml'),
      `version: 1
targets: [claude-code]
features: [rules]
`,
    );
    writeFileSync(
      join(TEST_DIR, '.agentsmesh', 'rules', '_root.md'),
      `---
root: true
description: "Global rules"
---
# Rules
`,
    );

    const result = await runMatrix({ global: true }, workspace);

    expect(result.exitCode).toBe(0);
    expect(result.data.targets).toContain('claude-code');
    expect(result.data.features.length).toBeGreaterThan(0);
    const rulesFeature = result.data.features.find((f) => f.name === 'rules');
    expect(rulesFeature).toBeDefined();
  });
});
