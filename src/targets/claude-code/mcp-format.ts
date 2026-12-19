import type { McpConfig, McpServer } from '../../core/types.js';
import { isRecord } from '../../utils/types/guards.js';
import { toStringArray, toStringRecord } from '../import/shared-import-helpers.js';

/** Claude Code and Deep Agents own the same .mcp.json path. Keep bytes identical. */
export function serializeClaudeMcp(config: McpConfig): string {
  const mcpServers = Object.fromEntries(
    Object.entries(config.mcpServers).map(([name, server]) => {
      const description =
        server.description === undefined ? {} : { description: server.description };
      return [
        name,
        'url' in server
          ? {
              ...description,
              type: server.type === 'sse' ? 'sse' : 'http',
              url: server.url,
              headers: server.headers,
            }
          : {
              ...description,
              type: 'stdio',
              command: server.command,
              args: server.args,
              env: server.env,
            },
      ];
    }),
  );
  return JSON.stringify({ mcpServers }, null, 2);
}

/** Convert the shared transport format to canonical types without coercing SDK/WS to HTTP. */
export function importClaudeMcpEntries(input: unknown): Record<string, McpServer> {
  const result: Array<[string, McpServer]> = [];
  if (!isRecord(input)) return {};
  for (const [name, entry] of Object.entries(input)) {
    if (!isRecord(entry) || entry.disabled === true || entry.enabled === false) continue;
    const type = entry.type;
    const description =
      typeof entry.description === 'string' ? { description: entry.description } : {};
    if (
      typeof entry.command === 'string' &&
      entry.command.trim() &&
      (type === undefined || type === 'stdio')
    ) {
      result.push([
        name,
        {
          ...description,
          type: 'stdio',
          command: entry.command,
          args: toStringArray(entry.args),
          env: toStringRecord(entry.env),
        },
      ]);
    } else if (
      typeof entry.url === 'string' &&
      entry.url.trim() &&
      (type === undefined ||
        type === 'url' ||
        type === 'http' ||
        type === 'streamable-http' ||
        type === 'streamable_http' ||
        type === 'sse')
    ) {
      result.push([
        name,
        {
          ...description,
          type: type === 'sse' ? 'sse' : 'url',
          url: entry.url,
          headers: toStringRecord(entry.headers),
          env: toStringRecord(entry.env),
        },
      ]);
    }
  }
  return Object.fromEntries(result);
}
