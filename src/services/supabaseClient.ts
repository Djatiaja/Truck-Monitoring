import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { AppConfig } from '../config/env.js';

export class ServiceUnavailableError extends Error {
  readonly statusCode = 503;

  constructor(message: string) {
    super(message);
    this.name = 'ServiceUnavailableError';
  }
}

let cachedClient: { key: string; client: SupabaseClient } | undefined;

export function getSupabaseAdminClient(config: AppConfig): SupabaseClient {
  if (!config.supabaseAdmin.configured) {
    throw new ServiceUnavailableError(
      'Supabase credentials are not configured. Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.'
    );
  }

  const cacheKey = `${config.supabaseAdmin.url}|${config.supabaseAdmin.serviceRoleKey}`;
  if (cachedClient && cachedClient.key === cacheKey) {
    return cachedClient.client;
  }

  const client = createClient(config.supabaseAdmin.url, config.supabaseAdmin.serviceRoleKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });

  cachedClient = { key: cacheKey, client };
  return client;
}
