/**
 * An output the engine refuses to write reaches an MCP client as `skipped` data
 * and as a warning with the same words the CLI prints.
 */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { McpContext } from '../../../../src/mcp/context.js';
import { orchestrateHandlers } from '../../../../src/mcp/handlers/orchestrate.js';

const PATH = '.factory/hooks.json';
const SKIPPED = { path: PATH, target: 'factory-droid', reason: expect.any(String) };

let root = '';
const ctx = (): McpContext => ({ projectRoot: root, loadCanonical: vi.fn() });

function write(rel: string, content: string): void {
  mkdirSync(dirname(join(root, rel)), { recursive: true });
  writeFileSync(join(root, rel), content);
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'am-mcp-skipped-'));
  write('agentsmesh.yaml', 'version: 1\ntargets: [factory-droid]\nfeatures: [hooks]\n');
  write('.agentsmesh/rules/_root.md', '---\nroot: true\ndescription: Root\n---\n# Root\n');
  write(
    '.agentsmesh/hooks.yaml',
    'PreToolUse:\n  - matcher: Bash\n    type: command\n    command: ./guard.sh\n',
  );
  write(PATH, '{ not json');
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

describe('MCP handlers and a skipped output', () => {
  it('generate returns it as data and as one warning', async () => {
    const out = await orchestrateHandlers.generate(ctx(), {});

    expect(out.skipped).toEqual([SKIPPED]);
    expect(out.warnings).toEqual([`Skipped ${PATH} (factory-droid): ${out.skipped[0]?.reason}`]);
  });

  it('generate returns an empty list when nothing was skipped', async () => {
    rmSync(join(root, PATH));

    const out = await orchestrateHandlers.generate(ctx(), {});

    expect([out.skipped, out.warnings]).toEqual([[], []]);
  });

  it('diff returns it like generate does, and writes nothing', async () => {
    const out = await orchestrateHandlers.diff(ctx(), {});

    expect(out).toEqual({
      willCreate: 0,
      willModify: 0,
      willDelete: 0,
      warnings: [`Skipped ${PATH} (factory-droid): ${out.skipped[0]?.reason}`],
      skipped: [SKIPPED],
    });
    const generated = await orchestrateHandlers.generate(ctx(), {});
    expect([out.skipped, out.warnings]).toEqual([generated.skipped, generated.warnings]);
  });

  it('diff returns empty lists when nothing would be skipped', async () => {
    rmSync(join(root, PATH));

    const out = await orchestrateHandlers.diff(ctx(), {});

    expect([out.willCreate, out.skipped, out.warnings]).toEqual([2, [], []]);
  });

  it('check reports it as drift', async () => {
    await orchestrateHandlers.generate(ctx(), {});

    const out = await orchestrateHandlers.check(ctx());

    expect([out.drift, out.outputDrift, out.canonicalDrift]).toEqual([true, true, false]);
    expect(out.outputsSkipped).toEqual([SKIPPED]);
  });

  it('convert returns it as a warning', async () => {
    write(
      '.claude/settings.json',
      JSON.stringify({
        hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'x' }] }] },
      }),
    );

    const out = await orchestrateHandlers.convert(ctx(), {
      from: 'claude-code',
      to: 'factory-droid',
    });

    expect(out.warnings).toHaveLength(1);
    expect(out.warnings[0]).toMatch(/^Skipped \.factory\/hooks\.json \(factory-droid\): \S/);
  });
});
