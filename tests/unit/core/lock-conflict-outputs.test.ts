import { describe, it, expect } from 'vitest';
import {
  mergeConflictedRecords,
  recoverConflictedLock,
} from '../../../src/core/lock-conflict-outputs.js';

function conflicted(ours: string[], theirs: string[], shared = 'checksums: {}'): string {
  return [shared, '<<<<<<< HEAD', ...ours, '=======', ...theirs, '>>>>>>> feature', ''].join('\n');
}

const mergeConflictedLockOutputs = (content: string): unknown =>
  mergeConflictedRecords(content).outputs;
const mergeConflictedOwnedEntries = (content: string): unknown =>
  mergeConflictedRecords(content).ownedEntries;

describe('mergeConflictedRecords outputs', () => {
  it('unions both sides', () => {
    const merged = mergeConflictedLockOutputs(
      conflicted(['outputs:', '  a.md: sha256:aaa'], ['outputs:', '  b.md: sha256:bbb']),
    );
    expect(merged).toEqual({ 'a.md': 'sha256:aaa', 'b.md': 'sha256:bbb' });
  });

  it('prefers our hash when both sides claim the same path', () => {
    const merged = mergeConflictedLockOutputs(
      conflicted(['outputs:', '  a.md: sha256:ours'], ['outputs:', '  a.md: sha256:theirs']),
    );
    expect(merged).toEqual({ 'a.md': 'sha256:ours' });
  });

  it('keeps outputs that sit outside the conflicted region', () => {
    const merged = mergeConflictedLockOutputs(
      [
        'outputs:',
        '  shared.md: sha256:s',
        '<<<<<<< HEAD',
        'lib_version: 1',
        '=======',
        'lib_version: 2',
        '>>>>>>> f',
        '',
      ].join('\n'),
    );
    expect(merged).toEqual({ 'shared.md': 'sha256:s' });
  });

  it('returns undefined when neither side has an outputs map', () => {
    expect(
      mergeConflictedLockOutputs(conflicted(['lib_version: 1'], ['lib_version: 2'])),
    ).toBeUndefined();
  });

  it('returns undefined for content with no conflict at all', () => {
    expect(mergeConflictedLockOutputs('checksums: {}\n')).toBeUndefined();
  });

  it('recovers the parsable side when the other is malformed YAML', () => {
    const merged = mergeConflictedLockOutputs(
      conflicted(['outputs:', '  a.md: sha256:aaa'], ['outputs:', '  : [unclosed']),
    );
    expect(merged).toEqual({ 'a.md': 'sha256:aaa' });
  });

  it('ignores non-string hash values', () => {
    const merged = mergeConflictedLockOutputs(
      conflicted(
        ['outputs:', '  a.md: sha256:aaa', '  bad.md:', '    nested: 1'],
        ['lib_version: 2'],
      ),
    );
    expect(merged).toEqual({ 'a.md': 'sha256:aaa' });
  });

  it('ignores an outputs key that is not a map', () => {
    expect(
      mergeConflictedLockOutputs(conflicted(['outputs: notamap'], ['outputs:', '  - a'])),
    ).toBeUndefined();
  });
});

describe('mergeConflictedRecords owned entries', () => {
  const side = (path: string, container: string, ...names: string[]): string[] => [
    'owned_entries:',
    `  ${path}:`,
    `    ${container}: [${names.join(', ')}]`,
  ];

  it('unions paths, containers and names of both sides', () => {
    expect(
      mergeConflictedOwnedEntries(
        conflicted(
          [...side('a.json', 'mcp', 'one'), '    permission: [bash]'],
          [...side('a.json', 'mcp', 'two'), '  b.json:', '    mcpServers: [three]'],
        ),
      ),
    ).toEqual({
      'a.json': { mcp: ['one', 'two'], permission: ['bash'] },
      'b.json': { mcpServers: ['three'] },
    });
  });

  it('recovers the parsable side when the other is malformed YAML', () => {
    expect(
      mergeConflictedOwnedEntries(conflicted(side('a.json', 'mcp', 'one'), ['a: b: : c'])),
    ).toEqual({ 'a.json': { mcp: ['one'] } });
  });

  it('returns undefined when neither side recorded any entry', () => {
    expect(mergeConflictedOwnedEntries(conflicted(['a: 1'], ['a: 2']))).toBeUndefined();
  });
});

describe('mergeConflictedRecords', () => {
  const skip = (path: string, reason: string): string[] => [
    `  ${path}:`,
    '    target: t',
    `    reason: ${reason}`,
  ];

  it('unions what keeps check red', () => {
    expect(
      mergeConflictedRecords(
        conflicted(
          ['stale_targets: [b, a]', 'skipped_outputs:', ...skip('x', 'ours')],
          ['stale_targets: [c, a]', 'skipped_outputs:', ...skip('x', 'theirs'), ...skip('y', 'z')],
        ),
      ),
    ).toEqual({
      staleTargets: ['a', 'b', 'c'],
      skippedOutputs: {
        x: { target: 't', reason: 'ours' },
        y: { target: 't', reason: 'z' },
      },
    });
  });

  it('ignores the common ancestor that diff3 markers add', () => {
    const content = [
      '<<<<<<< HEAD',
      'outputs: { a.md: ours }',
      '||||||| base',
      'outputs: { gone.md: base }',
      '=======',
      'outputs: { b.md: theirs }',
      '>>>>>>> feature',
      '',
    ].join('\n');
    expect(mergeConflictedRecords(content)).toEqual({
      outputs: { 'a.md': 'ours', 'b.md': 'theirs' },
    });
  });

  it('is empty for a lock without any record', () => {
    expect(mergeConflictedRecords(conflicted(['a: 1'], ['a: 2']))).toEqual({});
  });
});

describe('recoverConflictedLock', () => {
  it('has the records of both sides, and no checksums of either', () => {
    const shared = 'generated_at: then\nchecksums: { rules/a.md: sha256:a }\nstale_targets: [t]';
    expect(
      recoverConflictedLock(conflicted(['outputs: { a: 1x }'], ['outputs: { b: 2x }'], shared)),
    ).toEqual({
      generatedAt: '',
      generatedBy: '',
      libVersion: '',
      checksums: {},
      extends: {},
      packs: {},
      outputs: { a: '1x', b: '2x' },
      staleTargets: ['t'],
      conflicted: true,
    });
  });
});
