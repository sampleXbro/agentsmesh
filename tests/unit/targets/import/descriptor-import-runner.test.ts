/**
 * Descriptor-driven importer runner contract tests.
 *
 * Synthetic temp project + minimal descriptor — exercises every mode
 * (singleFile / directory / flatFile / mcpJson) and asserts that scope
 * variance with no `global` source silently skips the feature (Gap #3).
 */

import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { runDescriptorImport } from '../../../../src/targets/import/descriptor-import-runner.js';
import type { ImportFeatureSpec } from '../../../../src/targets/catalog/import-descriptor.js';
import {
  getDescriptor,
  registerTargetDescriptor,
  resetRegistry,
} from '../../../../src/targets/catalog/registry.js';
import type { TargetDescriptor } from '../../../../src/targets/catalog/target-descriptor.js';

let projectRoot: string;

function writeFile(rel: string, content: string): void {
  const abs = join(projectRoot, rel);
  mkdirSync(join(abs, '..'), { recursive: true });
  writeFileSync(abs, content);
}

function read(rel: string): string {
  return readFileSync(join(projectRoot, rel), 'utf-8');
}

function descriptorWith(overrides: Partial<TargetDescriptor>): TargetDescriptor {
  return {
    id: 'test-target',
    generators: { name: 'test-target', generateRules: () => [], importFrom: async () => [] },
    capabilities: {
      rules: 'native',
      additionalRules: 'none',
      commands: 'none',
      agents: 'none',
      skills: 'none',
      mcp: 'none',
      hooks: 'none',
      ignore: 'none',
      permissions: 'none',
    },
    emptyImportMessage: '',
    lintRules: null,
    project: {
      paths: { rulePath: (s: string) => s, commandPath: () => null, agentPath: () => null },
    },
    buildImportPaths: async () => {},
    detectionPaths: [],
    ...overrides,
  } as unknown as TargetDescriptor;
}

beforeEach(() => {
  projectRoot = mkdtempSync(join(tmpdir(), 'descriptor-import-runner-'));
});

afterEach(() => {
  rmSync(projectRoot, { recursive: true, force: true });
});

describe('runDescriptorImport — singleFile mode', () => {
  it('imports the first existing source file in the fallback chain', async () => {
    writeFile('.test/AGENTS.md', '# title\n');
    const descriptor = descriptorWith({
      importer: {
        rules: {
          feature: 'rules',
          mode: 'singleFile',
          source: { project: ['MISSING.md', '.test/AGENTS.md'] },
          canonicalDir: '.agentsmesh/rules',
          canonicalRootFilename: '_root.md',
          markAsRoot: true,
        },
      },
    });

    const results = await runDescriptorImport(descriptor, projectRoot, 'project', {
      normalize: (c) => c,
    });

    expect(results).toEqual([
      {
        fromTool: 'test-target',
        fromPath: join(projectRoot, '.test/AGENTS.md'),
        toPath: '.agentsmesh/rules/_root.md',
        feature: 'rules',
      },
    ]);
    expect(read('.agentsmesh/rules/_root.md')).toContain('root: true');
    expect(read('.agentsmesh/rules/_root.md')).toContain('# title');
  });

  it('honors a custom map callback in singleFile mode', async () => {
    writeFile('.test/AGENTS.md', '---\ndescription: D\nextra: drop-me\n---\nbody\n');
    const descriptor = descriptorWith({
      importer: {
        rules: {
          feature: 'rules',
          mode: 'singleFile',
          source: { project: ['.test/AGENTS.md'] },
          canonicalDir: '.agentsmesh/rules',
          canonicalRootFilename: '_root.md',
          map: async ({ destDir, normalizeTo }) => {
            const destPath = join(destDir, '_root.md');
            return {
              destPath,
              toPath: '.agentsmesh/rules/_root.md',
              content: `--- override ${normalizeTo(destPath).length}`,
            };
          },
        },
      },
    });
    const results = await runDescriptorImport(descriptor, projectRoot, 'project', {
      normalize: (c) => c,
    });
    expect(results).toHaveLength(1);
    expect(read('.agentsmesh/rules/_root.md').startsWith('--- override ')).toBe(true);
  });

  it('honors frontmatterRemap in singleFile mode', async () => {
    writeFile('.test/AGENTS.md', '---\ndescription: D\nextra: drop\n---\nbody\n');
    const descriptor = descriptorWith({
      importer: {
        rules: {
          feature: 'rules',
          mode: 'singleFile',
          source: { project: ['.test/AGENTS.md'] },
          canonicalDir: '.agentsmesh/rules',
          canonicalRootFilename: '_root.md',
          markAsRoot: true,
          // Drop the `extra` key so it doesn't leak into canonical frontmatter.
          frontmatterRemap: ({ description }) => ({ description }),
        },
      },
    });
    await runDescriptorImport(descriptor, projectRoot, 'project', { normalize: (c) => c });
    const written = read('.agentsmesh/rules/_root.md');
    expect(written).toContain('root: true');
    expect(written).toContain('description: D');
    expect(written).not.toContain('extra:');
  });

  it('returns no results when no source exists', async () => {
    const descriptor = descriptorWith({
      importer: {
        rules: {
          feature: 'rules',
          mode: 'singleFile',
          source: { project: ['MISSING.md'] },
          canonicalDir: '.agentsmesh/rules',
          canonicalRootFilename: '_root.md',
        },
      },
    });
    expect(
      await runDescriptorImport(descriptor, projectRoot, 'project', { normalize: (c) => c }),
    ).toEqual([]);
  });
});

describe('runDescriptorImport — directory mode with built-in mappers', () => {
  it('rule preset writes canonical rules with root: false', async () => {
    writeFile('.test/rules/foo.md', '---\ndescription: Foo\n---\n\n# foo body\n');
    const descriptor = descriptorWith({
      importer: {
        rules: {
          feature: 'rules',
          mode: 'directory',
          source: { project: ['.test/rules'] },
          canonicalDir: '.agentsmesh/rules',
          extensions: ['.md'],
          preset: 'rule',
        },
      },
    });
    const results = await runDescriptorImport(descriptor, projectRoot, 'project', {
      normalize: (c) => c,
    });
    expect(results).toHaveLength(1);
    expect(results[0]?.toPath).toBe('.agentsmesh/rules/foo.md');
    const written = read('.agentsmesh/rules/foo.md');
    expect(written).toContain('description: Foo');
    expect(written).toContain('# foo body');
  });

  it('command preset projects description and allowed-tools', async () => {
    writeFile(
      '.test/commands/run.md',
      '---\ndescription: Run x\nallowed-tools: [Read, Edit]\n---\nbody\n',
    );
    const descriptor = descriptorWith({
      importer: {
        commands: {
          feature: 'commands',
          mode: 'directory',
          source: { project: ['.test/commands'] },
          canonicalDir: '.agentsmesh/commands',
          extensions: ['.md'],
          preset: 'command',
        },
      },
    });
    const [result] = await runDescriptorImport(descriptor, projectRoot, 'project', {
      normalize: (c) => c,
    });
    expect(result?.toPath).toBe('.agentsmesh/commands/run.md');
    const written = read('.agentsmesh/commands/run.md');
    expect(written).toContain('Run x');
    expect(written).toContain('Read');
  });

  it('frontmatterRemap rewrites source-specific fields before serialization', async () => {
    writeFile('.test/rules/scoped.md', '---\napplyTo: src/**\n---\nbody\n');
    const descriptor = descriptorWith({
      importer: {
        rules: {
          feature: 'rules',
          mode: 'directory',
          source: { project: ['.test/rules'] },
          canonicalDir: '.agentsmesh/rules',
          extensions: ['.md'],
          preset: 'rule',
          frontmatterRemap: (fm) => ({ ...fm, globs: [String(fm.applyTo)] }),
        },
      },
    });
    const [result] = await runDescriptorImport(descriptor, projectRoot, 'project', {
      normalize: (c) => c,
    });
    expect(result).toBeDefined();
    expect(read('.agentsmesh/rules/scoped.md')).toContain('- src/**');
  });

  it('directory spec without preset or map throws a clear error', async () => {
    writeFile('.test/rules/oops.md', 'body');
    const descriptor = descriptorWith({
      importer: {
        rules: {
          feature: 'rules',
          mode: 'directory',
          source: { project: ['.test/rules'] },
          canonicalDir: '.agentsmesh/rules',
          extensions: ['.md'],
        },
      },
    });
    await expect(
      runDescriptorImport(descriptor, projectRoot, 'project', { normalize: (c) => c }),
    ).rejects.toThrow(/needs a `preset` or `map`/);
  });
});

describe('runDescriptorImport — flatFile mode', () => {
  it('copies an ignore file verbatim with trimmed trailing whitespace', async () => {
    writeFile('.testignore', 'node_modules\n.cache\n\n\n');
    const descriptor = descriptorWith({
      importer: {
        ignore: {
          feature: 'ignore',
          mode: 'flatFile',
          source: { project: ['.testignore'] },
          canonicalDir: '.agentsmesh',
          canonicalFilename: '.agentsmesh/ignore',
        },
      },
    });
    const results = await runDescriptorImport(descriptor, projectRoot, 'project', {
      normalize: (c) => c,
    });
    expect(results).toEqual([
      {
        fromTool: 'test-target',
        fromPath: join(projectRoot, '.testignore'),
        toPath: '.agentsmesh/ignore',
        feature: 'ignore',
      },
    ]);
    expect(read('.agentsmesh/ignore')).toBe('node_modules\n.cache');
  });
});

describe('runDescriptorImport — mcpJson mode', () => {
  it('parses stdio + http servers and writes canonical mcp.json', async () => {
    writeFile(
      '.test/mcp.json',
      JSON.stringify({
        mcpServers: {
          local: { command: 'node', args: ['server.js'] },
          remote: { url: 'https://example.com/mcp' },
          ignored: { foo: 'bar' },
        },
      }),
    );
    const descriptor = descriptorWith({
      importer: {
        mcp: {
          feature: 'mcp',
          mode: 'mcpJson',
          source: { project: ['.test/mcp.json'] },
          canonicalDir: '.agentsmesh',
          canonicalFilename: '.agentsmesh/mcp.json',
        },
      },
    });
    const results = await runDescriptorImport(descriptor, projectRoot, 'project', {
      normalize: (c) => c,
    });
    expect(results).toHaveLength(1);
    const written = JSON.parse(read('.agentsmesh/mcp.json')) as {
      mcpServers: Record<string, { type: string }>;
    };
    expect(Object.keys(written.mcpServers).sort()).toEqual(['local', 'remote']);
    expect(written.mcpServers.local!.type).toBe('stdio');
    expect(written.mcpServers.remote!.type).toBe('http');
  });

  it('merges imported servers with existing canonical mcp.json', async () => {
    writeFile(
      '.agentsmesh/mcp.json',
      JSON.stringify({
        mcpServers: {
          existing: { type: 'stdio', command: 'keep-me', args: [], env: {} },
          shared: { type: 'stdio', command: 'old-cmd', args: [], env: {} },
        },
      }),
    );
    writeFile(
      '.test/mcp.json',
      JSON.stringify({
        mcpServers: {
          shared: { command: 'new-cmd', args: ['--flag'] },
          added: { url: 'https://example.com/new' },
        },
      }),
    );
    const descriptor = descriptorWith({
      importer: {
        mcp: {
          feature: 'mcp',
          mode: 'mcpJson',
          source: { project: ['.test/mcp.json'] },
          canonicalDir: '.agentsmesh',
          canonicalFilename: '.agentsmesh/mcp.json',
        },
      },
    });
    await runDescriptorImport(descriptor, projectRoot, 'project', {
      normalize: (c) => c,
    });
    const written = JSON.parse(read('.agentsmesh/mcp.json')) as {
      mcpServers: Record<string, { type: string; command?: string }>;
    };
    expect(Object.keys(written.mcpServers).sort()).toEqual(['added', 'existing', 'shared']);
    expect(written.mcpServers.existing!.command).toBe('keep-me');
    expect(written.mcpServers.shared!.command).toBe('new-cmd');
    expect(written.mcpServers.added!.type).toBe('http');
  });

  it('writes nothing when the JSON has no valid servers', async () => {
    writeFile('.test/mcp.json', '{}');
    const descriptor = descriptorWith({
      importer: {
        mcp: {
          feature: 'mcp',
          mode: 'mcpJson',
          source: { project: ['.test/mcp.json'] },
          canonicalDir: '.agentsmesh',
          canonicalFilename: '.agentsmesh/mcp.json',
        },
      },
    });
    expect(
      await runDescriptorImport(descriptor, projectRoot, 'project', { normalize: (c) => c }),
    ).toEqual([]);
    expect(existsSync(join(projectRoot, '.agentsmesh/mcp.json'))).toBe(false);
  });
});

describe('runDescriptorImport — decodeMcpServers from a plugin', () => {
  const RAW = { ours: { cmd: 'npx' } };

  function withDecoder(
    decodeMcpServers: (servers: unknown) => unknown,
  ): Promise<{ imported: string[]; stderr: string }> {
    writeFile('.test/mcp.json', JSON.stringify({ mcpServers: RAW }));
    writeFile('.testignore', 'dist\n');
    const descriptor = descriptorWith({
      importer: {
        mcp: {
          feature: 'mcp',
          mode: 'mcpJson',
          source: { project: ['.test/mcp.json'] },
          canonicalDir: '.agentsmesh',
          canonicalFilename: 'mcp.json',
          decodeMcpServers: decodeMcpServers as ImportFeatureSpec['decodeMcpServers'],
        },
        ignore: {
          feature: 'ignore',
          mode: 'flatFile',
          source: { project: ['.testignore'] },
          canonicalDir: '.agentsmesh',
          canonicalFilename: 'ignore',
        },
      },
    });
    return captureStderr(async () => {
      const results = await runDescriptorImport(descriptor, projectRoot, 'project', {
        normalize: (c) => c,
      });
      return results.map((result) => result.toPath);
    });
  }

  async function captureStderr(
    run: () => Promise<string[]>,
  ): Promise<{ imported: string[]; stderr: string }> {
    let stderr = '';
    const spy = vi.spyOn(process.stderr, 'write').mockImplementation((chunk) => {
      stderr += String(chunk);
      return true;
    });
    try {
      return { imported: await run(), stderr };
    } finally {
      spy.mockRestore();
    }
  }

  const source = (): string => join(projectRoot, '.test/mcp.json').replaceAll('\\', '/');

  it('gives the decoder the raw server map and writes what it returns', async () => {
    const seen: unknown[] = [];
    const { imported } = await withDecoder((servers) => {
      seen.push(servers);
      return { ours: { type: 'stdio', command: 'npx', args: ['-y'], env: { A: '1' } } };
    });
    expect(seen).toEqual([RAW]);
    expect(imported).toEqual(['.agentsmesh/mcp.json', '.agentsmesh/ignore']);
    expect(JSON.parse(read('.agentsmesh/mcp.json'))).toEqual({
      mcpServers: { ours: { type: 'stdio', command: 'npx', args: ['-y'], env: { A: '1' } } },
    });
  });

  it('skips MCP import with a warning when the decoder throws, and imports the rest', async () => {
    const { imported, stderr } = await withDecoder(() => {
      throw new Error('unknown transport');
    });
    expect(imported).toEqual(['.agentsmesh/ignore']);
    expect(existsSync(join(projectRoot, '.agentsmesh/mcp.json'))).toBe(false);
    expect(stderr).toBe(`⚠ skipping MCP servers in ${source()}: unknown transport\n`);
  });

  it('drops entries that are not MCP servers and fills in missing fields', async () => {
    const { imported, stderr } = await withDecoder(() => ({
      ours: { command: 'npx' },
      remote: { url: 'https://example.com/mcp', headers: { A: 'b', bad: 1 } },
      empty: {},
      text: 'npx',
      list: ['npx'],
      nothing: null,
    }));
    expect(imported).toEqual(['.agentsmesh/mcp.json', '.agentsmesh/ignore']);
    expect(JSON.parse(read('.agentsmesh/mcp.json'))).toEqual({
      mcpServers: {
        ours: { type: 'stdio', command: 'npx', args: [], env: {} },
        remote: { type: 'http', url: 'https://example.com/mcp', headers: { A: 'b' }, env: {} },
      },
    });
    expect(stderr).toBe(
      `⚠ skipping MCP servers in ${source()}: not a command or url server: empty, text, list, nothing\n`,
    );
  });

  it.each([undefined, null, [], 'servers'])(
    'imports no servers when it returns %j',
    async (out) => {
      const { imported, stderr } = await withDecoder(() => out);
      expect(imported).toEqual(['.agentsmesh/ignore']);
      expect(existsSync(join(projectRoot, '.agentsmesh/mcp.json'))).toBe(false);
      expect(stderr).toBe('');
    },
  );
});

describe('runDescriptorImport — a registered plugin with decodeMcpServers', () => {
  beforeEach(async () => {
    const fixture = join(process.cwd(), 'tests/fixtures/plugins/rich-plugin/index.js');
    const mod = (await import(pathToFileURL(fixture).href)) as { descriptor: TargetDescriptor };
    registerTargetDescriptor(mod.descriptor);
  });

  afterEach(() => resetRegistry());

  it.each(['project', 'global'] as const)(
    'imports the decoded servers in %s scope',
    async (scope) => {
      writeFile(
        '.rich/mcp.json',
        JSON.stringify({
          mcpServers: {
            local: { command: 'npx', args: ['-y', 'ctx'] },
            remote: { endpoint: 'https://example.com/mcp' },
            paused: { command: 'npx', off: true },
          },
        }),
      );
      expect(await runDescriptorImport(getDescriptor('rich-plugin')!, projectRoot, scope)).toEqual([
        {
          fromTool: 'rich-plugin',
          fromPath: join(projectRoot, '.rich/mcp.json'),
          toPath: '.agentsmesh/mcp.json',
          feature: 'mcp',
        },
      ]);
      expect(JSON.parse(read('.agentsmesh/mcp.json'))).toEqual({
        mcpServers: {
          local: { type: 'stdio', command: 'npx', args: ['-y', 'ctx'], env: {} },
          remote: { type: 'http', url: 'https://example.com/mcp', headers: {}, env: {} },
        },
      });
    },
  );
});

describe('runDescriptorImport — scope variance (Gap #3 absorption)', () => {
  it('skips features whose source omits the active scope', async () => {
    writeFile('.test/AGENTS.md', '# present\n');
    writeFile('.test/hooks.json', '{}');
    const descriptor = descriptorWith({
      importer: {
        rules: {
          feature: 'rules',
          mode: 'singleFile',
          source: { project: ['.test/AGENTS.md'], global: ['.test/AGENTS.md'] },
          canonicalDir: '.agentsmesh/rules',
          canonicalRootFilename: '_root.md',
          markAsRoot: true,
        },
        hooks: {
          // No `global` source — runner must skip this in global mode without
          // the importer body needing an `if (scope === 'global')` branch.
          feature: 'hooks',
          mode: 'flatFile',
          source: { project: ['.test/hooks.json'] },
          canonicalDir: '.agentsmesh',
          canonicalFilename: '.agentsmesh/hooks.json',
        },
      },
    });

    const projectResults = await runDescriptorImport(descriptor, projectRoot, 'project', {
      normalize: (c) => c,
    });
    expect(projectResults.map((r) => r.feature).sort()).toEqual(['hooks', 'rules']);

    const globalResults = await runDescriptorImport(descriptor, projectRoot, 'global', {
      normalize: (c) => c,
    });
    expect(globalResults.map((r) => r.feature)).toEqual(['rules']);
  });

  it('returns nothing when the descriptor has no importer block', async () => {
    const descriptor = descriptorWith({});
    expect(
      await runDescriptorImport(descriptor, projectRoot, 'project', { normalize: (c) => c }),
    ).toEqual([]);
  });

  it('processes multiple specs for the same feature in declaration order', async () => {
    writeFile('.test/legacy/old.md', '---\n---\nbody\n');
    writeFile('.test/new/fresh.md', '---\n---\nbody\n');
    const descriptor = descriptorWith({
      importer: {
        rules: [
          {
            feature: 'rules',
            mode: 'directory',
            source: { project: ['.test/legacy'] },
            canonicalDir: '.agentsmesh/rules/legacy',
            extensions: ['.md'],
            preset: 'rule',
          },
          {
            feature: 'rules',
            mode: 'directory',
            source: { project: ['.test/new'] },
            canonicalDir: '.agentsmesh/rules/fresh',
            extensions: ['.md'],
            preset: 'rule',
          },
        ],
      },
    });
    const results = await runDescriptorImport(descriptor, projectRoot, 'project', {
      normalize: (c) => c,
    });
    expect(results.map((r) => r.toPath).sort()).toEqual([
      '.agentsmesh/rules/fresh/fresh.md',
      '.agentsmesh/rules/legacy/old.md',
    ]);
  });
});

describe('runDescriptorImport — bare canonicalFilename joined with canonicalDir', () => {
  it('flatFile with bare filename resolves via canonicalDir', async () => {
    writeFile('.testignore', 'dist\n');
    const descriptor = descriptorWith({
      importer: {
        ignore: {
          feature: 'ignore',
          mode: 'flatFile',
          source: { project: ['.testignore'] },
          canonicalDir: '.agentsmesh',
          canonicalFilename: 'ignore',
        },
      },
    });
    const results = await runDescriptorImport(descriptor, projectRoot, 'project', {
      normalize: (c) => c,
    });
    expect(results[0]?.toPath).toBe('.agentsmesh/ignore');
    expect(read('.agentsmesh/ignore')).toBe('dist');
  });
});
