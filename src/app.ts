import path from 'node:path';
import { fileURLToPath } from 'node:url';
import cors from 'cors';
import express, {
  type Express,
  type NextFunction,
  type Request,
  type RequestHandler,
  type Response,
} from 'express';
import * as helmetModule from 'helmet';
import multer from 'multer';

type HelmetCallable = (options?: helmetModule.HelmetOptions) => RequestHandler;
const helmet: HelmetCallable =
  typeof (helmetModule as unknown as { default?: unknown }).default === 'function'
    ? (helmetModule as unknown as { default: HelmetCallable }).default
    : (helmetModule as unknown as HelmetCallable);
import { loadConfig, type AppConfig } from './config/env.js';
import { createSystemRoutes } from './routes/system.js';
import { createTruckRoutes } from './routes/trucks.js';
import { SupabaseFrameRepository } from './services/frameStore.js';
import { ServiceUnavailableError } from './services/supabaseClient.js';
import type { FrameRepository } from './types/truck.js';

export interface AppDependencies {
  config?: AppConfig;
  repository?: FrameRepository;
}

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.resolve(currentDir, '../public');

export function createApp(deps: AppDependencies = {}): Express {
  const config = deps.config ?? loadConfig();
  const repository = deps.repository ?? new SupabaseFrameRepository(config);

  const app = express();
  app.disable('x-powered-by');

  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'", 'https://cdn.jsdelivr.net', 'https://esm.sh'],
          connectSrc: [
            "'self'",
            'https://*.supabase.co',
            'wss://*.supabase.co',
            'https://cdn.jsdelivr.net',
            'https://esm.sh',
          ],
          imgSrc: ["'self'", 'data:', 'blob:', 'https://*.supabase.co'],
          styleSrc: ["'self'", "'unsafe-inline'"],
        },
      },
    })
  );

  app.use(
    cors({
      origin: config.corsOrigins === '*' ? true : config.corsOrigins,
    })
  );

  app.use('/api', createSystemRoutes(config));
  app.use('/api/trucks', createTruckRoutes(config, repository));

  app.use(express.static(publicDir));

  app.use('/api', (_req: Request, res: Response) => {
    res.status(404).json({ ok: false, error: 'API route not found' });
  });

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        res.status(413).json({
          ok: false,
          error: `Uploaded file exceeds maximum allowed size (${config.maxFrameBytes} bytes)`,
        });
        return;
      }
      res.status(400).json({ ok: false, error: `Upload error: ${err.message}` });
      return;
    }

    if (err && typeof err === 'object' && 'type' in err && (err as { type?: string }).type === 'entity.too.large') {
      res.status(413).json({
        ok: false,
        error: `Payload exceeds maximum allowed size (${config.maxFrameBytes} bytes)`,
      });
      return;
    }

    if (err instanceof ServiceUnavailableError) {
      res.status(err.statusCode).json({ ok: false, error: err.message });
      return;
    }

    const message = err instanceof Error ? err.message : 'Internal server error';
    console.error('[TruckMonitoringAPI Error]', err);
    res.status(500).json({
      ok: false,
      error: config.nodeEnv === 'production' ? 'Internal server error' : message,
    });
  });

  return app;
}

const app = createApp();

export default app;
