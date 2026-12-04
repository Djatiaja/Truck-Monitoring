import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';

function sha256Digest(value: string): Buffer {
  return crypto.createHash('sha256').update(value, 'utf8').digest();
}

function extractApiKey(req: Request): string | undefined {
  const headerKey = req.header('x-api-key');
  if (headerKey && headerKey.trim()) {
    return headerKey.trim();
  }

  const authHeader = req.header('authorization');
  if (authHeader && authHeader.toLowerCase().startsWith('bearer ')) {
    const token = authHeader.slice(7).trim();
    return token || undefined;
  }

  return undefined;
}

export function createApiKeyAuth(allowedKeys: string[]) {
  const allowedDigests = allowedKeys.map(sha256Digest);

  return function requireEsp32ApiKey(req: Request, res: Response, next: NextFunction): void {
    if (allowedDigests.length === 0) {
      res.status(503).json({
        ok: false,
        error: 'Server API key authentication is not configured',
      });
      return;
    }

    const providedKey = extractApiKey(req);
    if (!providedKey) {
      res.status(401).json({
        ok: false,
        error: 'Missing API key (provide x-api-key header or Bearer token)',
      });
      return;
    }

    const providedDigest = sha256Digest(providedKey);
    let matched = false;
    for (const digest of allowedDigests) {
      if (crypto.timingSafeEqual(providedDigest, digest)) {
        matched = true;
      }
    }

    if (!matched) {
      res.status(401).json({
        ok: false,
        error: 'Invalid API key',
      });
      return;
    }

    next();
  };
}
