import type { McpConfig, McpServer } from '../../core/types.js';
import { isRecord } from '../../utils/types/guards.js';
import { toStringArray, toStringRecord } from '../import/shared-import-helpers.js';

/** The remote transports with a name of their own; every other one is Streamable HTTP. */
const NAMED_TRANSPORTS: readonly string[] = ['sse', 'ws'];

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
              type: NAMED_TRANSPORTS.includes(server.type) ? server.type : 'http',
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

/** Convert the shared transport format to canonical types; an SDK server has none. */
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
        type === 'sse' ||
        type === 'ws')
    ) {
      result.push([
        name,
        {
          ...description,
          type: type === 'sse' || type === 'ws' || type === 'url' ? type : 'http',
          url: entry.url,
          headers: toStringRecord(entry.headers),
          env: toStringRecord(entry.env),
        },
      ]);
    }
  }
  return Object.fromEntries(result);
}
