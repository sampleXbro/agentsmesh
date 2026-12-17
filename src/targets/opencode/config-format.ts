/** JSONC-compatible config readers for OpenCode V1 and V2. */
import { parse as parseJsonc, type ParseError } from 'jsonc-parser';
import { isRecord } from '../../utils/types/guards.js';

export function parseOpenCodeConfig(text: string): Record<string, unknown> | null {
  const errors: ParseError[] = [];
  const parsed: unknown = parseJsonc(text, errors, { allowTrailingComma: true });
  return errors.length === 0 && isRecord(parsed) ? parsed : null;
}

/** A V1 server can be named "servers"; distinguish its type from a V2 map. */
export function hasV2McpBlock(mcp: unknown): mcp is Record<string, unknown> & {
  servers: Record<string, unknown>;
} {
  return (
    isRecord(mcp) &&
    isRecord(mcp.servers) &&
    mcp.servers.type !== 'local' &&
    mcp.servers.type !== 'remote' &&
    typeof mcp.servers.url !== 'string' &&
    !Array.isArray(mcp.servers.command)
  );
}

export function codeConfigPaths(scope: 'project' | 'global'): string[] {
  return scope === 'global'
    ? ['.config/opencode/opencode.json', '.config/opencode/opencode.jsonc']
    : ['opencode.json', 'opencode.jsonc', '.opencode/opencode.json', '.opencode/opencode.jsonc'];
}
