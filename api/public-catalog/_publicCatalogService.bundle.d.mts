import type { IncomingMessage, ServerResponse } from 'node:http';

export declare function handlePublicCatalogRequest(
  req: IncomingMessage & { query?: Record<string, unknown> },
  res: ServerResponse
): Promise<void>;

export declare function handlePublicCatalogInvalidateRequest(
  req: IncomingMessage & { body?: unknown },
  res: ServerResponse
): Promise<void>;

export declare function invalidatePublicCatalogCache(reason?: string): number;
