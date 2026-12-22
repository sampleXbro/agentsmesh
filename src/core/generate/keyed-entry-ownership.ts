/**
 * Entry-level ownership of a map the user shares with agentsmesh: MCP servers or
 * permission keys inside a tool config. The lock records which entries the last
 * run wrote, so a run can revoke those and never touch the others.
 */

import { isRecord } from '../../utils/types/guards.js';

type Entries = Record<string, unknown>;

/** Container key (`mcpServers`, `mcp`, `permission`) to the entry names agentsmesh wrote. */
export type OwnedEntryNames = Record<string, string[]>;

/** Output path to the entries agentsmesh wrote there; `owned_entries` in the lock. */
export type OwnedEntriesByPath = Readonly<Record<string, OwnedEntryNames>>;

/** What one merge knows about the previous run, and where it records its own entries. */
export interface OwnedEntryLedger {
  /** Names the previous run wrote; undefined when the lock has no record of this file. */
  previous(container: string): readonly string[] | undefined;
  /** Record the names this run generates, also when there are none, before any early return. */
  claim(container: string, names: readonly string[]): void;
}

export interface RecordingLedger extends OwnedEntryLedger {
  /** Everything claimed so far, empty containers too; undefined when no merger claimed. */
  claimed(): OwnedEntryNames | undefined;
}

/** `earlier` holds claims a pending result for the same file already made in this run. */
export function createOwnedEntryLedger(
  previous: OwnedEntryNames | undefined,
  earlier?: OwnedEntryNames,
): RecordingLedger {
  const claims = new Map<string, Set<string>>(
    Object.entries(earlier ?? {}).map(([container, names]) => [container, new Set(names)]),
  );
  return {
    previous: (container) => (previous === undefined ? undefined : (previous[container] ?? [])),
    claim(container, names) {
      const known = claims.get(container) ?? new Set<string>();
      for (const name of names) known.add(name);
      claims.set(container, known);
    },
    claimed() {
      return claims.size > 0
        ? Object.fromEntries(
            [...claims].map(([container, names]) => [container, [...names].sort()]),
          )
        : undefined;
    },
  };
}

export function unionOwnedEntries(
  a: OwnedEntryNames | undefined,
  b: OwnedEntryNames | undefined,
): OwnedEntryNames | undefined {
  if (!a || !b) return a ?? b;
  const union = createOwnedEntryLedger(undefined, a);
  for (const [container, names] of Object.entries(b)) union.claim(container, names);
  return union.claimed();
}

/**
 * Claim the generated names. A file that could not be merged gained and lost
 * nothing, so there the claims of the previous run simply stay.
 */
export function claimEntries(
  ledger: OwnedEntryLedger | undefined,
  container: string,
  generated: Entries,
  outcome: 'merged' | 'left-alone' = 'merged',
): void {
  ledger?.claim(
    container,
    outcome === 'merged' ? Object.keys(generated) : (ledger.previous(container) ?? []),
  );
}

/** The user switched this entry off in the tool; deleting it would lose their setup. */
function isSwitchedOff(value: unknown): boolean {
  return isRecord(value) && (value.disabled === true || value.enabled === false);
}

/**
 * Names of `base` that canonical dropped: the previous run wrote them and the
 * user has not switched them off. Without a record there are none.
 */
export function revokedEntries(
  base: Entries,
  generated: Entries,
  previouslyOwned: readonly string[] | undefined,
): string[] {
  return Object.keys(base).filter(
    (name) =>
      previouslyOwned?.includes(name) === true &&
      !Object.hasOwn(generated, name) &&
      !isSwitchedOff(base[name]),
  );
}

/**
 * Merge generated entries into `base`, in base order, and drop the revoked ones.
 *
 * @param combine - Builds the value of an entry present on both sides
 */
export function mergeOwnedEntries(
  base: Entries,
  generated: Entries,
  previouslyOwned: readonly string[] | undefined,
  combine: (current: unknown, next: unknown) => unknown = (_current, next) => next,
): Entries {
  const revoked = new Set(revokedEntries(base, generated, previouslyOwned));
  const kept = Object.entries(base)
    .filter(([name]) => !revoked.has(name))
    .map(([name, current]): [string, unknown] => [
      name,
      Object.hasOwn(generated, name) ? combine(current, generated[name]) : current,
    ]);
  const added = Object.entries(generated).filter(([name]) => !Object.hasOwn(base, name));
  return Object.fromEntries([...kept, ...added]);
}
