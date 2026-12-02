import type { IncomingMessage, ServerResponse } from 'node:http';
import { handlePublicCatalogRequest } from './_publicCatalogService.bundle.mjs';

interface VercelRequest extends IncomingMessage {
  query?: Record<string, unknown>;
}

export default async function handler(
  req: VercelRequest,
  res: ServerResponse
): Promise<void> {
  try {
    await handlePublicCatalogRequest(req, res);
  } catch (err) {
    console.error('[NIZAL Vercel Public Catalog Error]', err);
    if (!res.writableEnded) {
      res.statusCode = 500;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(
        JSON.stringify({
          code: 'server/internal-error',
          error: 'حدث خطأ داخلي في الخادم أثناء تحميل الفهرس العام.',
        })
      );
    }
  }
}
