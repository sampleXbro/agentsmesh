import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { GenerateResult } from '../../../../src/core/types.js';
import { revokeOwnedEntries } from '../../../../src/core/generate/revoke-entries.js';
import {
  registerTargetDescriptor,
  resetRegistry,
} from '../../../../src/targets/catalog/registry.js';
import type { TargetDescriptor } from '../../../../src/targets/catalog/target-descriptor.js';

const PATH = '.mcp.json';
const OWNED = { [PATH]: { mcpServers: ['ours'] } };
const ON_DISK = '{\n  "mcpServers": {\n    "ours": {},\n    "mine": {}\n  }\n}\n';

let root: string;

/** Lists `shared.json` as shared, but has no merge hook for it. */
function pluginWithoutMerger(): TargetDescriptor {
  return {
    id: 'no-merger',
    metadata: {
      displayName: 'No merger',
      category: 'cli',
      officialUrl: 'https://example.test/no-merger',
      shortDescription: 'Shares a file without a merge hook',
    },
    generators: { name: 'no-merger', generateRules: () => [], importFrom: async () => [] },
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
    emptyImportMessage: 'nothing',
    lintRules: null,
    project: {
      managedOutputs: { dirs: [], files: [], coOwnedFiles: ['shared.json'] },
      paths: {
        rulePath: (slug: string) => `.probe/${slug}.md`,
        commandPath: () => null,
        agentPath: () => null,
      },
    },
    buildImportPaths: async () => {},
    detectionPaths: [],
  } as unknown as TargetDescriptor;
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'am-revoke-'));
});

afterEach(() => {
  resetRegistry();
  rmSync(root, { recursive: true, force: true });
});

async function revoke(
  results: GenerateResult[],
  targets: readonly string[],
  previousOwned: Parameters<typeof revokeOwnedEntries>[4] = OWNED,
): Promise<GenerateResult[]> {
  await revokeOwnedEntries(results, targets, root, 'project', previousOwned);
  return results;
}

describe('revokeOwnedEntries', () => {
  it('removes recorded entries from a file nothing generates any more', async () => {
    writeFileSync(join(root, PATH), ON_DISK);
    const [result, ...rest] = await revoke([], ['cursor', 'claude-code', 'deepagents-cli']);
    expect(rest).toEqual([]);
    expect(result).toMatchObject({ target: 'claude-code', path: PATH, status: 'updated' });
    expect(JSON.parse(result!.content)).toEqual({ mcpServers: { mine: {} } });
  });

  it('does not create a file the user deleted', async () => {
    expect(await revoke([], ['claude-code'])).toEqual([]);
  });

  it('does nothing without a record', async () => {
    writeFileSync(join(root, PATH), ON_DISK);
    await revokeOwnedEntries([], ['claude-code'], root, 'project', undefined);
    expect(await revoke([], ['claude-code'], {})).toEqual([]);
  });

  it('leaves the file alone when no configured target shares it', async () => {
    writeFileSync(join(root, PATH), ON_DISK);
    expect(await revoke([], ['windsurf'])).toEqual([]);
  });

  it('leaves a skipped file and an already merged container alone', async () => {
    writeFileSync(join(root, PATH), ON_DISK);
    const base = { target: 'claude-code', path: PATH, content: ON_DISK };
    const skipped: GenerateResult = { ...base, status: 'skipped', skipReason: 'not readable' };
    expect(await revoke([skipped], ['claude-code'])).toEqual([skipped]);
    const merged: GenerateResult = {
      ...base,
      status: 'unchanged',
      ownedEntries: { mcpServers: [] },
    };
    expect(await revoke([merged], ['claude-code'])).toEqual([merged]);
  });

  it('keeps the content when a plugin has no merge hook for the file', async () => {
    registerTargetDescriptor(pluginWithoutMerger());
    const previous = { 'shared.json': { servers: ['ours'] } };
    writeFileSync(join(root, 'shared.json'), '{"servers":{"ours":{}}}');
    expect(await revoke([], ['no-merger'], previous)).toEqual([
      {
        target: 'no-merger',
        path: 'shared.json',
        content: '{"servers":{"ours":{}}}',
        currentContent: '{"servers":{"ours":{}}}',
        status: 'unchanged',
        isCleanup: true,
      },
    ]);
    const pending: GenerateResult = {
      target: 'no-merger',
      path: 'shared.json',
      content: 'new',
      status: 'updated',
    };
    expect((await revoke([pending], ['no-merger'], previous)).map((r) => r.content)).toEqual([
      'new',
    ]);
  });

  it('does not let a merger that ignores the record empty the servers of this run', async () => {
    registerTargetDescriptor({
      ...pluginWithoutMerger(),
      mergeGeneratedOutputContent: (_existing, _pending, newContent) => newContent,
    });
    writeFileSync(join(root, PATH), ON_DISK);
    const current: GenerateResult = {
      target: 'no-merger',
      path: PATH,
      content: '{"mcpServers":{"a":{}}}',
      status: 'updated',
    };
    const [after, ...others] = await revoke([current], ['no-merger']);
    expect(others).toEqual([]);
    expect(after).toMatchObject({ content: current.content, status: 'updated' });
    expect(after?.ownedEntries).toBeUndefined();
  });
});
