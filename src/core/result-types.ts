/** Result of generating files for a target */
export interface GenerateResult {
  /** Target tool ID */
  target: string;
  /** File path (relative to project root) */
  path: string;
  /** File content (what would be written) */
  content: string;
  /** Current on-disk content, set when status is updated or unchanged */
  currentContent?: string;
  /** What happened: created, updated, unchanged, skipped */
  status: 'created' | 'updated' | 'unchanged' | 'skipped';
  /** If skipped, why */
  skipReason?: string;
  /** What the user should know about this output; the output is still written. */
  notices?: string[];
  /**
   * After the run the file holds nothing agentsmesh wrote: only old entries were
   * taken out, or the user's own copies do. The lock does not list it as an output.
   */
  isCleanup?: boolean;
  /**
   * Map entries this run wrote into a file the user also owns: container key
   * (`mcpServers`) to entry names. Recorded in the lock, so a later run removes
   * only these.
   */
  ownedEntries?: Record<string, string[]>;
}

/** Result of importing from a tool */
export interface ImportResult {
  /** Source tool */
  fromTool: string;
  /** Source file path */
  fromPath: string;
  /** Destination canonical path */
  toPath: string;
  /** What was imported */
  feature: string;
}

/** Lint diagnostic */
export interface LintDiagnostic {
  level: 'error' | 'warning';
  file: string;
  target: string;
  message: string;
}

/** Feature support level per target */
export type SupportLevel = 'native' | 'embedded' | 'partial' | 'none';

/** Compatibility matrix row */
export interface CompatibilityRow {
  feature: string;
  count: number;
  support: Record<string, SupportLevel>;
}
