/** The native `tools` list of a Rovo Dev subagent. */

import { ROVO_SUBAGENT_TOOLS } from './tool-names.js';

export interface AgentToolLimits {
  readonly tools: readonly string[];
  readonly disallowedTools: readonly string[];
}

const WRITE_TOOLS = ['create_file', 'delete_file', 'move_file', 'find_and_replace_code'];

/** Native tools that do the job of a canonical tool, so a deny has to block all of them. */
const DENIED_WITH: ReadonlyMap<string, readonly string[]> = new Map([
  ['Read', ['open_files', 'expand_code_chunks']],
  ['Glob', ['expand_folder']],
  ['Write', WRITE_TOOLS],
  ['Edit', WRITE_TOOLS],
  ['MultiEdit', WRITE_TOOLS],
  ['NotebookEdit', WRITE_TOOLS],
]);

/** A scoped deny (`Bash(rm:*)`) cannot be expressed in the list, so the whole tool goes. */
function deniedTools(disallowed: readonly string[]): ReadonlySet<string> {
  const names = disallowed.map((tool) => tool.replace(/\(.*$/s, '').trim());
  return new Set(
    names.flatMap((name) => DENIED_WITH.get(name) ?? ROVO_SUBAGENT_TOOLS.get(name) ?? []),
  );
}

/**
 * Null means "no limits", so the file gets no `tools` key. An empty list means the
 * agent can get none of its tools, and must not be written: without a list it could
 * use every tool.
 */
export function subagentTools({ tools, disallowedTools }: AgentToolLimits): string[] | null {
  if (tools.length === 0 && disallowedTools.length === 0) return null;
  const wanted =
    tools.length === 0
      ? [...ROVO_SUBAGENT_TOOLS.values()]
      : tools.flatMap((tool) => ROVO_SUBAGENT_TOOLS.get(tool) ?? []);
  const denied = deniedTools(disallowedTools);
  return [...new Set(wanted)].filter((tool) => !denied.has(tool));
}
