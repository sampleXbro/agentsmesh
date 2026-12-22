import { describe, expect, it } from 'vitest';
import { createOwnedEntryLedger } from '../../../../src/core/generate/keyed-entry-ownership.js';
import {
  mcpServersJsonMerger,
  mergeMcpServersJson,
} from '../../../../src/core/generate/mcp-servers-merge.js';

const OWNED = ['type', 'command', 'args', 'env'];
const GENERATED = JSON.stringify({ mcpServers: { ctx: { command: 'npx' } } });

describe('mergeMcpServersJson', () => {
  it('returns the generated content when there is no base', () => {
    expect(mergeMcpServersJson(null, GENERATED, OWNED)).toBe(GENERATED);
  });

  // A base we cannot parse is a file we do not understand — MCP config files are
  // comment-legal in several tools — so it is preserved rather than replaced.
  it('preserves a base that is not a JSON object', () => {
    expect(mergeMcpServersJson('[1,2]', GENERATED, OWNED)).toBe('[1,2]');
    expect(mergeMcpServersJson('not json', GENERATED, OWNED)).toBe('not json');
    const jsonc = '{\n  // mine\n  "mcpServers": {}\n}';
    expect(mergeMcpServersJson(jsonc, GENERATED, OWNED)).toBe(jsonc);
  });

  it('still writes the generated document when there is no base', () => {
    expect(mergeMcpServersJson(null, GENERATED, OWNED)).toBe(GENERATED);
  });

  it('keeps foreign top-level keys and per-server keys canonical cannot express', () => {
    const base = JSON.stringify({
      $schema: 'x',
      mcpServers: { ctx: { command: 'old', tools: ['search'], enabled: false } },
    });
    expect(mergeMcpServersJson(base, GENERATED, OWNED)).toBe(
      JSON.stringify(
        {
          $schema: 'x',
          mcpServers: { ctx: { command: 'npx', tools: ['search'], enabled: false } },
        },
        null,
        2,
      ),
    );
  });

  describe('a server canonical no longer lists', () => {
    const base = JSON.stringify({
      mcpServers: { mine: { command: 'm' }, ctx: {}, gone: { command: 'x' } },
    });
    const merge = (previous?: string[]): unknown => {
      const ledger = createOwnedEntryLedger(previous && { mcpServers: previous });
      return JSON.parse(mergeMcpServersJson(base, GENERATED, OWNED, { ledger })).mcpServers;
    };

    it('is removed when the last run wrote it, and a server the user added stays', () => {
      expect(merge(['ctx', 'gone'])).toEqual({ mine: { command: 'm' }, ctx: { command: 'npx' } });
    });

    it('stays when nothing records who wrote it', () => {
      const all = { mine: { command: 'm' }, ctx: { command: 'npx' }, gone: { command: 'x' } };
      expect(merge()).toEqual(all);
      expect(JSON.parse(mergeMcpServersJson(base, GENERATED, OWNED)).mcpServers).toEqual(all);
    });

    it('stays when the user switched it off', () => {
      const off = JSON.stringify({ mcpServers: { gone: { command: 'x', disabled: true } } });
      const ledger = createOwnedEntryLedger({ mcpServers: ['gone'] });
      expect(JSON.parse(mergeMcpServersJson(off, GENERATED, OWNED, { ledger })).mcpServers).toEqual(
        { gone: { command: 'x', disabled: true }, ctx: { command: 'npx' } },
      );
    });

    it('is removed without a record in a file agentsmesh owns alone', () => {
      const out = mergeMcpServersJson(base, GENERATED, OWNED, { ownsServerSet: true });
      expect(JSON.parse(out).mcpServers).toEqual({ ctx: { command: 'npx' } });
    });
  });

  it('claims what it generates, and keeps older claims when it cannot merge', () => {
    const merged = createOwnedEntryLedger({ mcpServers: ['old'] });
    mergeMcpServersJson('{}', GENERATED, OWNED, { ledger: merged });
    expect(merged.claimed()).toEqual({ mcpServers: ['ctx'] });

    const leftAlone = createOwnedEntryLedger({ mcpServers: ['old'] });
    mergeMcpServersJson('// jsonc\n{}', GENERATED, OWNED, { ledger: leftAlone });
    expect(leftAlone.claimed()).toEqual({ mcpServers: ['old'] });
  });

  it('merges a server map under another top-level key', () => {
    const base = JSON.stringify({ inputs: [1], servers: { mine: { url: 'u' } } });
    const generated = JSON.stringify({ servers: { ctx: { command: 'npx' } } });
    expect(
      JSON.parse(mergeMcpServersJson(base, generated, OWNED, { container: 'servers' })),
    ).toEqual({ inputs: [1], servers: { mine: { url: 'u' }, ctx: { command: 'npx' } } });
  });

  it('ignores a non-object server entry on either side', () => {
    const base = JSON.stringify({ mcpServers: { ctx: 'bogus' } });
    const generated = JSON.stringify({ mcpServers: { ctx: { command: 'npx' }, bad: 7 } });
    expect(mergeMcpServersJson(base, generated, OWNED)).toBe(
      JSON.stringify({ mcpServers: { ctx: { command: 'npx' } } }, null, 2),
    );
  });

  it('leaves the base alone when the generated content has no server map', () => {
    expect(mergeMcpServersJson('{"other":1}', '{"other":2}', OWNED)).toBe('{"other":1}');
  });
});

describe('mcpServersJsonMerger', () => {
  it('declines a path it does not own', () => {
    expect(
      mcpServersJsonMerger(['a.json'], OWNED)('{}', undefined, GENERATED, 'b.json'),
    ).toBeNull();
  });

  it('prefers a pending result over the on-disk file as merge base', () => {
    const pending = { content: JSON.stringify({ $schema: 'pending' }) };
    expect(
      mcpServersJsonMerger(['a.json'], OWNED)(
        JSON.stringify({ $schema: 'disk' }),
        pending,
        GENERATED,
        'a.json',
      ),
    ).toBe(
      JSON.stringify({ $schema: 'pending', mcpServers: { ctx: { command: 'npx' } } }, null, 2),
    );
  });
});
