import { Router, type NextFunction, type Request, type Response } from 'express';
import type { AppConfig } from '../config/env.js';
import { createApiKeyAuth } from '../middleware/auth.js';
import { createUploadParser, type RequestWithFrame } from '../middleware/uploadParser.js';
import type { FrameRepository } from '../types/truck.js';
import { isValidTruckId, parseBooleanFlag, parseOptionalNumber } from '../utils/validators.js';

export function createTruckRoutes(config: AppConfig, repository: FrameRepository): Router {
  const router = Router();
  const requireApiKey = createApiKeyAuth(config.esp32ApiKeys);
  const parseUpload = createUploadParser(config.maxFrameBytes);

  function validateTruckIdParam(req: Request, res: Response, next: NextFunction): void {
    const truckId = req.params.truckId ?? '';
    if (!isValidTruckId(truckId)) {
      res.status(400).json({
        ok: false,
        error: 'Invalid truckId (allowed: 1-64 chars of letters, numbers, _ or -)',
      });
      return;
    }
    next();
  }

  router.post(
    '/:truckId/frame',
    requireApiKey,
    validateTruckIdParam,
    parseUpload,
    async (req: RequestWithFrame, res: Response, next: NextFunction) => {
      try {
        const truckId = req.params.truckId as string;
        const frame = req.uploadedFrame;
        if (!frame) {
          res.status(400).json({ ok: false, error: 'Missing uploaded frame' });
          return;
        }

        const archiveOverride =
          parseBooleanFlag(req.query.archive) ?? parseBooleanFlag(req.header('x-archive'));
        const archive = archiveOverride ?? config.enableArchiveDefault;

        const capturedAt = parseOptionalNumber(req.header('x-captured-at')) ?? Date.now();
        const rssi = parseOptionalNumber(req.header('x-rssi'));
        const battery = parseOptionalNumber(req.header('x-battery'));

        const record = await repository.saveFrame({
          truckId,
          frame,
          archive,
          metadata: {
            capturedAt,
            rssi,
            battery,
          },
        });

        res.status(201).json({
          ok: true,
          truckId: record.truckId,
          seq: record.seq,
          archived: archive,
          imageUrl: record.imageUrl,
          archiveUrl: record.archiveUrl ?? null,
          updatedAt: record.updatedAt,
          sizeBytes: record.sizeBytes,
        });
      } catch (err) {
        next(err);
      }
    }
  );

  router.delete(
    '/:truckId',
    requireApiKey,
    validateTruckIdParam,
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const truckId = req.params.truckId as string;
        const result = await repository.deleteTruck(truckId);
        res.json({
          ok: true,
          ...result,
        });
      } catch (err) {
        next(err);
      }
    }
  );

  router.get('/', async (_req: Request, res: Response, next: NextFunction) => {
    try {
      const trucks = await repository.listTrucks();
      res.json({
        ok: true,
        count: trucks.length,
        trucks,
      });
    } catch (err) {
      next(err);
    }
  });

  router.get('/:truckId/history', validateTruckIdParam, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const truckId = req.params.truckId as string;
      const rawLimit = typeof req.query.limit === 'string' ? Number(req.query.limit) : 20;
      const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(1, Math.trunc(rawLimit)), 100) : 20;
      const history = await repository.getTruckHistory(truckId, limit);

      res.json({
        ok: true,
        truckId,
        count: history.length,
        history,
      });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
