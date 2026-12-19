import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runLint } from '../../../src/core/lint/linter.js';
import type { CanonicalFiles, CanonicalCommand } from '../../../src/core/types.js';
import type { ValidatedConfig } from '../../../src/config/core/schema.js';
import { TARGET_IDS } from '../../../src/targets/catalog/target-ids.js';

const baseConfig: ValidatedConfig = {
  version: 1,
  targets: [...TARGET_IDS],
  features: ['rules', 'commands', 'agents', 'skills', 'mcp', 'hooks', 'ignore', 'permissions'],
  extends: [],
  overrides: {},
  collaboration: { strategy: 'merge', lock_features: [] },
};

const emptyCanonical: CanonicalFiles = {
  rules: [],
  commands: [],
  agents: [],
  skills: [],
  mcp: null,
  permissions: null,
  hooks: null,
  ignore: [],
};

describe('runLint dispatches to descriptor lint hooks', () => {
  let projectRoot: string;

  beforeEach(() => {
    projectRoot = mkdtempSync(join(tmpdir(), 'am-lint-dispatch-'));
  });

  afterEach(() => {
    rmSync(projectRoot, { recursive: true, force: true });
  });

  it('uses copilot lint.commands when commands feature is enabled', async () => {
    const command: CanonicalCommand = {
      source: '.agentsmesh/commands/x.md',
      name: 'x',
      description: '',
      allowedTools: ['Read'],
      body: '',
    };
    const config: ValidatedConfig = {
      ...baseConfig,
      targets: ['copilot'],
      features: ['commands'],
    };
    const canonical = { ...emptyCanonical, commands: [command] };
    const { diagnostics } = await runLint(config, canonical, projectRoot);
    expect(diagnostics).toContainEqual(
      expect.objectContaining({
        target: 'copilot',
        file: command.source,
        message: expect.stringContaining('allowed-tools'),
      }),
    );

    const disabled = await runLint({ ...config, features: [] }, canonical, projectRoot);
    expect(disabled.diagnostics).toEqual([]);
  });

  it('uses cursor lint.mcp when mcp feature is enabled', async () => {
    const config: ValidatedConfig = {
      ...baseConfig,
      targets: ['cursor'],
      features: ['mcp'],
    };
    const canonical: CanonicalFiles = {
      ...emptyCanonical,
      mcp: {
        mcpServers: {
          fs: {
            type: 'stdio',
            command: 'npx',
            args: ['-y', '@modelcontextprotocol/server-filesystem'],
            env: { KEY: '${HOME}' },
          },
        },
      },
    };
    const { diagnostics } = await runLint(config, canonical, projectRoot);
    expect(diagnostics.some((d) => d.message.includes('interpolation'))).toBe(true);
  });
});
