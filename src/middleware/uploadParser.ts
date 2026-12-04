import express, { type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import type { UploadedFrame } from '../types/truck.js';
import { detectImageContentType } from '../utils/validators.js';

export interface RequestWithFrame extends Request {
  uploadedFrame?: UploadedFrame;
}

const RAW_MIME_TYPES = ['image/jpeg', 'image/png', 'application/octet-stream'];
const PREFERRED_FIELD_NAMES = new Set(['image', 'file', 'frame', 'photo']);

function pickMultipartFile(files: Express.Multer.File[] | undefined): Express.Multer.File | undefined {
  if (!files || files.length === 0) {
    return undefined;
  }
  return files.find((f) => PREFERRED_FIELD_NAMES.has(f.fieldname)) ?? files[0];
}

export function createUploadParser(maxFrameBytes: number) {
  const rawParser = express.raw({
    type: RAW_MIME_TYPES,
    limit: maxFrameBytes,
  });

  const multipartParser = multer({
    storage: multer.memoryStorage(),
    limits: {
      fileSize: maxFrameBytes,
      files: 1,
    },
  }).any();

  function attachValidatedBuffer(
    req: RequestWithFrame,
    res: Response,
    next: NextFunction,
    buffer: Buffer | undefined
  ): void {
    if (!buffer || buffer.length === 0) {
      res.status(400).json({
        ok: false,
        error: 'Empty image payload',
      });
      return;
    }

    const contentType = detectImageContentType(buffer);
    if (!contentType) {
      res.status(415).json({
        ok: false,
        error: 'Unsupported or corrupted image data (expected valid JPEG or PNG)',
      });
      return;
    }

    req.uploadedFrame = {
      buffer,
      contentType,
      sizeBytes: buffer.length,
    };
    next();
  }

  return function parseFrameUpload(req: RequestWithFrame, res: Response, next: NextFunction): void {
    const contentTypeHeader = (req.headers['content-type'] ?? '').toLowerCase();

    if (contentTypeHeader.startsWith('multipart/form-data')) {
      multipartParser(req, res, (err) => {
        if (err) {
          next(err);
          return;
        }
        const files = Array.isArray(req.files) ? req.files : undefined;
        const selected = pickMultipartFile(files);
        if (!selected) {
          res.status(400).json({
            ok: false,
            error: 'No image file found in multipart/form-data request',
          });
          return;
        }
        attachValidatedBuffer(req, res, next, selected.buffer);
      });
      return;
    }

    if (
      RAW_MIME_TYPES.some((mime) => contentTypeHeader.startsWith(mime))
    ) {
      rawParser(req, res, (err) => {
        if (err) {
          next(err);
          return;
        }
        const buffer = Buffer.isBuffer(req.body) ? req.body : undefined;
        attachValidatedBuffer(req, res, next, buffer);
      });
      return;
    }

    res.status(415).json({
      ok: false,
      error:
        'Unsupported Content-Type. Use image/jpeg, image/png, application/octet-stream, or multipart/form-data',
    });
  };
}
