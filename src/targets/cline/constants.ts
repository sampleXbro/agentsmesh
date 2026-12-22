/** Cline CLI/SDK paths; older AgentsMesh locations are retained for import only. */

export const CLINE_TARGET = 'cline';
export const CLINE_RULES_DIR = '.cline/rules';
export const CLINE_IGNORE = '.clineignore';
/** Written by earlier versions; Cline itself reads only the global settings file. */
export const CLINE_MCP_SETTINGS = '.cline/mcp.json';
export const CLINE_GLOBAL_MCP_SETTINGS = '.cline/data/settings/cline_mcp_settings.json';
export const CLINE_MCP_SETTINGS_LEGACY = '.cline/mcp_settings.json';
export const CLINE_MCP_SETTINGS_LEGACY_AGENTSMESH = '.cline/cline_mcp_settings.json';

/** Skills directory (project) — CLI docs: `.cline/skills/` */
export const CLINE_SKILLS_DIR = '.cline/skills';
export const CLINE_GLOBAL_SKILLS_DIR = '.cline/skills';
export const CLINE_GLOBAL_SKILLS_DIR_LEGACY = '.cline/data/settings/skills';

/** Combined YAML of earlier versions, import only. */
export const CLINE_AGENTS_FILE = '.cline/agents.yaml';
/** One YAML file per agent; older versions wrote `.md` files here. */
export const CLINE_AGENTS_DIR = '.cline/agents';

/** Workflows directory (.clinerules/workflows/*.md → canonical commands) — not covered by CLI docs, unchanged */
export const CLINE_WORKFLOWS_DIR = '.clinerules/workflows';

/** Root compatibility file (Cline cross-tool; same content as root rule) */
export const CLINE_AGENTS_MD = 'AGENTS.md';
export const CLINE_GLOBAL_AGENTS_MD = '.agents/AGENTS.md';

/**
 * Hooks directory — CLI docs: `.cline/hooks/` (project) and `~/.cline/hooks`
 * (global, also configurable via `--hooks-dir`/`CLINE_HOOKS_DIR`). Both
 * scopes resolve to the same relative path against their respective roots.
 */
export const CLINE_HOOKS_DIR = '.cline/hooks';

export const CLINE_GLOBAL_RULES_DIR = '.cline/rules';
export const CLINE_GLOBAL_RULES_DIR_LEGACY = '.cline/data/settings/rules';
/** Global workflows directory — not covered by CLI docs, unchanged (IDE-era path) */
export const CLINE_GLOBAL_WORKFLOWS_DIR = 'Documents/Cline/Workflows';
