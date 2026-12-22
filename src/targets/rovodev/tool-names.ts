/** Names of the Rovo Dev tools canonical can address, in canonical and native spelling. */

/**
 * Known one-to-one names only. A canonical tool that is not here has no Rovo Dev
 * counterpart, and a scoped one (`Bash(git status)`) must never widen to the whole tool.
 */
export const ROVO_FILE_TOOLS: ReadonlyMap<string, string> = new Map([
  ['Read', 'open_files'],
  ['Grep', 'grep'],
  ['create_file', 'create_file'],
  ['delete_file', 'delete_file'],
  ['move_file', 'move_file'],
  ['find_and_replace_code', 'find_and_replace_code'],
  ['open_files', 'open_files'],
  ['expand_code_chunks', 'expand_code_chunks'],
  ['expand_folder', 'expand_folder'],
  ['grep', 'grep'],
]);

/** The same names for a subagent `tools` list, where the shell is a tool like any other. */
export const ROVO_SUBAGENT_TOOLS: ReadonlyMap<string, string> = new Map([
  ...ROVO_FILE_TOOLS,
  ['Bash', 'bash'],
  ['bash', 'bash'],
]);

const CANONICAL_NAMES: ReadonlyMap<string, string> = new Map([
  ['open_files', 'Read'],
  ['grep', 'Grep'],
  ['bash', 'Bash'],
]);

/** The canonical spelling of a native tool; a tool without one keeps its own name. */
export function canonicalToolName(native: string): string {
  return CANONICAL_NAMES.get(native) ?? native;
}
