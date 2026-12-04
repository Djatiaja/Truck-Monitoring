import { Router, type Request, type Response } from 'express';
import type { AppConfig } from '../config/env.js';

export function createSystemRoutes(config: AppConfig): Router {
  const router = Router();

  router.get('/health', (_req: Request, res: Response) => {
    res.json({
      ok: true,
      service: 'truck-monitoring-backend',
      timestamp: new Date().toISOString(),
      supabaseConfigured: config.supabaseAdmin.configured,
      supabasePublicConfigured: config.supabasePublic.configured,
      bucket: config.supabaseAdmin.bucket,
      archiveDefault: config.enableArchiveDefault,
      autoDeletePreviousLiveFile: config.autoDeletePreviousLiveFile,
      maxFrameBytes: config.maxFrameBytes,
    });
  });

  router.get('/config/public', (_req: Request, res: Response) => {
    res.json({
      ok: true,
      supabase: config.supabasePublic,
    });
  });

  return router;
}
