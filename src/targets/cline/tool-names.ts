/** Claude tool names of canonical files and the tool ids of Cline. */

/** Every built-in SDK tool, with the canonical names it stands for. */
const SDK_TOOLS: Readonly<Record<string, readonly string[]>> = {
  read_files: ['Read'],
  search_codebase: ['Grep'],
  run_commands: ['Bash'],
  fetch_web_content: ['WebFetch'],
  // A session offers one of these two, depending on the model.
  editor: ['Edit', 'Write'],
  apply_patch: ['Edit', 'Write'],
  skills: ['Skill'],
  ask_question: [],
  submit_and_exit: [],
};

/** Ids of the older extension; Cline still accepts them. */
const OLDER_TOOLS: Readonly<Record<string, readonly string[]>> = {
  read_file: ['Read'],
  search_files: ['Grep'],
  execute_command: ['Bash'],
  replace_in_file: ['Edit'],
  write_to_file: ['Write'],
};

export const CLINE_TOOLS: Readonly<Record<string, readonly string[]>> = {
  ...SDK_TOOLS,
  ...OLDER_TOOLS,
};

/** Empty for a tool Cline lacks, and for `Bash(git *)`: its shell tool has no limits. */
function clineIds(tool: string): string[] {
  if (Object.hasOwn(CLINE_TOOLS, tool)) return [tool];
  return Object.keys(SDK_TOOLS).filter((id) => SDK_TOOLS[id]?.includes(tool));
}

export function toClineTools(tools: readonly string[]): string[] {
  return [...new Set(tools.flatMap(clineIds))];
}

/** Ids without a canonical name stay as they are. */
export function toCanonicalTools(ids: readonly string[]): string[] {
  return [
    ...new Set(
      ids.flatMap((id) => {
        const names = Object.hasOwn(CLINE_TOOLS, id) ? CLINE_TOOLS[id] : undefined;
        return names && names.length > 0 ? names : [id];
      }),
    ),
  ];
}

/**
 * The disallowed tools an agent can still use. Cline has only a list of allowed
 * tools, so a tool is blocked when that list exists and leaves it out.
 */
export function toolsStillAllowed(
  tools: readonly string[],
  disallowed: readonly string[],
): string[] {
  if (tools.length === 0) return [...disallowed];
  const allowed = new Set(toClineTools(tools));
  return disallowed.filter((tool) =>
    clineIds(tool.replace(/\(.*$/s, '')).some((id) => allowed.has(id)),
  );
}

export function toolsWithoutClineId(tools: readonly string[]): string[] {
  return tools.filter((tool) => clineIds(tool).length === 0);
}
