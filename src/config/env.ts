import 'dotenv/config';
import { z } from 'zod';
import type { PublicSupabaseConfig } from '../types/truck.js';

const envSchema = z.object({
  PORT: z.coerce.number().int().positive().default(3000),
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  ESP32_API_KEYS: z.string().default(''),
  MAX_FRAME_BYTES: z.coerce.number().int().positive().max(4_500_000).default(4_194_304),
  ENABLE_ARCHIVE_DEFAULT: z.string().default('false'),
  AUTO_DELETE_PREVIOUS_LIVE_FILE: z.string().default('true'),
  ARCHIVE_RETENTION_COUNT: z.coerce.number().int().min(0).default(50),
  CORS_ORIGINS: z.string().default('*'),

  SUPABASE_URL: z.string().default(''),
  SUPABASE_SERVICE_ROLE_KEY: z.string().default(''),
  SUPABASE_ANON_KEY: z.string().default(''),
  SUPABASE_STORAGE_BUCKET: z.string().default('truck-frames'),
});

export interface AppConfig {
  port: number;
  nodeEnv: 'development' | 'production' | 'test';
  esp32ApiKeys: string[];
  maxFrameBytes: number;
  enableArchiveDefault: boolean;
  autoDeletePreviousLiveFile: boolean;
  archiveRetentionCount: number;
  corsOrigins: string[] | '*';
  supabaseAdmin: {
    url: string;
    serviceRoleKey: string;
    bucket: string;
    configured: boolean;
  };
  supabasePublic: PublicSupabaseConfig;
}

function splitCsv(raw: string): string[] {
  return raw
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

function parseBoolEnv(raw: string): boolean {
  return ['true', '1', 'yes'].includes(raw.trim().toLowerCase());
}

export function loadConfig(source: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = envSchema.parse(source);

  const corsRaw = parsed.CORS_ORIGINS.trim();
  const corsOrigins = corsRaw === '*' || corsRaw === '' ? '*' : splitCsv(corsRaw);

  const url = parsed.SUPABASE_URL.trim().replace(/\/+$/, '');
  const serviceRoleKey = parsed.SUPABASE_SERVICE_ROLE_KEY.trim();
  const anonKey = parsed.SUPABASE_ANON_KEY.trim();
  const bucket = parsed.SUPABASE_STORAGE_BUCKET.trim() || 'truck-frames';

  return {
    port: parsed.PORT,
    nodeEnv: parsed.NODE_ENV,
    esp32ApiKeys: splitCsv(parsed.ESP32_API_KEYS),
    maxFrameBytes: parsed.MAX_FRAME_BYTES,
    enableArchiveDefault: parseBoolEnv(parsed.ENABLE_ARCHIVE_DEFAULT),
    autoDeletePreviousLiveFile: parseBoolEnv(parsed.AUTO_DELETE_PREVIOUS_LIVE_FILE),
    archiveRetentionCount: parsed.ARCHIVE_RETENTION_COUNT,
    corsOrigins,
    supabaseAdmin: {
      url,
      serviceRoleKey,
      bucket,
      configured: Boolean(url && serviceRoleKey && bucket),
    },
    supabasePublic: {
      configured: Boolean(url && anonKey),
      url,
      anonKey,
      bucket,
    },
  };
}
