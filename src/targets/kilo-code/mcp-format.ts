import { parse as parseJsonc, type ParseError } from 'jsonc-parser';
import type { McpServer } from '../../core/mcp-types.js';
import { isRecord } from '../../utils/types/guards.js';

export function parseKiloConfig(text: string): Record<string, unknown> | null {
  const errors: ParseError[] = [];
  const parsed: unknown = parseJsonc(text, errors, { allowTrailingComma: true });
  return errors.length === 0 && isRecord(parsed) ? parsed : null;
}

export function toKiloMcpServer(server: McpServer): Record<string, unknown> {
  if ('url' in server) {
    return {
      type: 'remote',
      url: server.url,
      ...(Object.keys(server.headers).length && { headers: server.headers }),
    };
  }
  return {
    type: 'local',
    command: [server.command, ...server.args],
    ...(Object.keys(server.env).length && { environment: server.env }),
  };
}

function strings(value: unknown): Record<string, string> {
  return Object.fromEntries(
    Object.entries(isRecord(value) ? value : {}).filter(
      (entry): entry is [string, string] => typeof entry[1] === 'string',
    ),
  );
}

export function fromKiloMcpServer(value: unknown): McpServer | null {
  if (!isRecord(value) || value.enabled === false || value.disabled === true) return null;
  const description =
    typeof value.description === 'string' ? { description: value.description } : {};
  if (value.type === 'remote' && typeof value.url === 'string' && value.url.trim()) {
    return {
      type: 'url',
      url: value.url,
      headers: strings(value.headers),
      env: {},
      ...description,
    };
  }
  if (value.type !== 'local' || !Array.isArray(value.command)) return null;
  if (!value.command.every((part) => typeof part === 'string')) return null;
  const [command, ...args] = value.command as string[];
  if (!command?.trim()) return null;
  return { type: 'stdio', command, args, env: strings(value.environment), ...description };
}
