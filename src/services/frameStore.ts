import crypto from 'node:crypto';
import type { AppConfig } from '../config/env.js';
import type {
  DeleteTruckResult,
  FrameRepository,
  FrameSaveInput,
  HistoryFrameRecord,
  LiveTruckRecord,
  SupportedImageType,
  TruckSnapshot,
} from '../types/truck.js';
import { extensionForContentType } from '../utils/validators.js';
import { getSupabaseAdminClient } from './supabaseClient.js';

interface UpsertTruckRpcRow {
  truck_id: string;
  image_url: string;
  image_path: string;
  archive_url: string | null;
  is_archived_frame: boolean;
  updated_at: number;
  captured_at: number;
  seq: number;
  size_bytes: number;
  content_type: SupportedImageType;
  rssi: number | null;
  battery: number | null;
  previous_image_path: string | null;
  previous_is_archived_frame: boolean | null;
}

interface TruckDbRow {
  truck_id: string;
  image_url: string;
  image_path: string;
  archive_url: string | null;
  is_archived_frame: boolean;
  updated_at: number;
  captured_at: number;
  seq: number;
  size_bytes: number;
  content_type: SupportedImageType;
  rssi: number | null;
  battery: number | null;
}

interface HistoryDbRow {
  id: string;
  truck_id: string;
  image_url: string;
  image_path: string;
  updated_at: number;
  captured_at: number;
  size_bytes: number;
  content_type: SupportedImageType;
  rssi: number | null;
  battery: number | null;
}

function mapLiveRow(row: TruckDbRow | UpsertTruckRpcRow): LiveTruckRecord {
  return {
    truckId: row.truck_id,
    imageUrl: row.image_url,
    ...(row.archive_url ? { archiveUrl: row.archive_url } : {}),
    isArchivedFrame: row.is_archived_frame,
    updatedAt: Number(row.updated_at),
    capturedAt: Number(row.captured_at),
    seq: Number(row.seq),
    sizeBytes: Number(row.size_bytes),
    contentType: row.content_type,
    ...(row.rssi !== null && row.rssi !== undefined ? { rssi: Number(row.rssi) } : {}),
    ...(row.battery !== null && row.battery !== undefined ? { battery: Number(row.battery) } : {}),
  };
}

function mapHistoryRow(row: HistoryDbRow): HistoryFrameRecord {
  return {
    id: row.id,
    truckId: row.truck_id,
    imageUrl: row.image_url,
    updatedAt: Number(row.updated_at),
    capturedAt: Number(row.captured_at),
    sizeBytes: Number(row.size_bytes),
    contentType: row.content_type,
    ...(row.rssi !== null && row.rssi !== undefined ? { rssi: Number(row.rssi) } : {}),
    ...(row.battery !== null && row.battery !== undefined ? { battery: Number(row.battery) } : {}),
  };
}

export class SupabaseFrameRepository implements FrameRepository {
  constructor(private readonly config: AppConfig) {}

  async saveFrame(input: FrameSaveInput): Promise<LiveTruckRecord> {
    const supabase = getSupabaseAdminClient(this.config);
    const bucket = this.config.supabaseAdmin.bucket;

    const now = Date.now();
    const ext = extensionForContentType(input.frame.contentType);
    const shortId = crypto.randomUUID().slice(0, 8);
    const prefix = input.archive ? 'archive' : 'live';
    const storagePath = `trucks/${input.truckId}/${prefix}-${now}-${shortId}.${ext}`;
    const cacheControl = input.archive ? '31536000' : '60';

    const { error: uploadError } = await supabase.storage
      .from(bucket)
      .upload(storagePath, input.frame.buffer, {
        contentType: input.frame.contentType,
        cacheControl,
        upsert: false,
      });

    if (uploadError) {
      throw new Error(`Supabase Storage upload failed: ${uploadError.message}`);
    }

    const { data: publicUrlData } = supabase.storage.from(bucket).getPublicUrl(storagePath);
    const imageUrl = publicUrlData.publicUrl;

    const { data: rpcData, error: rpcError } = await supabase.rpc('upsert_truck_frame', {
      p_truck_id: input.truckId,
      p_image_url: imageUrl,
      p_image_path: storagePath,
      p_archive_url: input.archive ? imageUrl : null,
      p_is_archived_frame: input.archive,
      p_updated_at: now,
      p_captured_at: input.metadata.capturedAt,
      p_size_bytes: input.frame.sizeBytes,
      p_content_type: input.frame.contentType,
      p_rssi: input.metadata.rssi ?? null,
      p_battery: input.metadata.battery ?? null,
    });

    if (rpcError || !Array.isArray(rpcData) || rpcData.length === 0) {
      await supabase.storage.from(bucket).remove([storagePath]).catch(() => undefined);
      throw new Error(`Supabase DB upsert failed: ${rpcError?.message ?? 'Empty RPC response'}`);
    }

    const row = rpcData[0] as UpsertTruckRpcRow;

    if (input.archive) {
      const historyId = `${now}-${shortId}`;
      const { error: histError } = await supabase.from('truck_history').insert({
        id: historyId,
        truck_id: input.truckId,
        image_url: imageUrl,
        image_path: storagePath,
        updated_at: now,
        captured_at: input.metadata.capturedAt,
        size_bytes: input.frame.sizeBytes,
        content_type: input.frame.contentType,
        rssi: input.metadata.rssi ?? null,
        battery: input.metadata.battery ?? null,
      });

      if (histError) {
        console.warn('[SupabaseHistory] Failed to insert history row:', histError.message);
      } else if (this.config.archiveRetentionCount > 0) {
        await this.trimHistory(input.truckId, this.config.archiveRetentionCount);
      }
    }

    if (
      this.config.autoDeletePreviousLiveFile &&
      row.previous_image_path &&
      row.previous_image_path !== storagePath &&
      !row.previous_is_archived_frame
    ) {
      await supabase.storage
        .from(bucket)
        .remove([row.previous_image_path])
        .catch((err) => {
          console.warn('[StorageCleanup] Failed to remove previous live file:', err);
        });
    }

    return mapLiveRow(row);
  }

  private async trimHistory(truckId: string, retentionCount: number): Promise<void> {
    const supabase = getSupabaseAdminClient(this.config);
    const bucket = this.config.supabaseAdmin.bucket;

    const { data, error } = await supabase
      .from('truck_history')
      .select('id, image_path')
      .eq('truck_id', truckId)
      .order('updated_at', { ascending: false })
      .range(retentionCount, retentionCount + 199);

    if (error || !data || data.length === 0) {
      return;
    }

    const rows = data as Array<{ id: string; image_path: string }>;
    const ids = rows.map((r) => r.id);
    const paths = rows.map((r) => r.image_path).filter(Boolean);

    await supabase.from('truck_history').delete().in('id', ids);

    if (paths.length > 0) {
      await supabase.storage
        .from(bucket)
        .remove(paths)
        .catch((err) => {
          console.warn('[StorageCleanup] Failed to remove trimmed history files:', err);
        });
    }
  }

  async listTrucks(): Promise<TruckSnapshot[]> {
    const supabase = getSupabaseAdminClient(this.config);
    const { data, error } = await supabase
      .from('trucks')
      .select('*')
      .order('updated_at', { ascending: false });

    if (error) {
      throw new Error(`Supabase listTrucks failed: ${error.message}`);
    }

    return ((data ?? []) as TruckDbRow[]).map((row) => ({
      truckId: row.truck_id,
      live: mapLiveRow(row),
    }));
  }

  async getTruckHistory(truckId: string, limit: number): Promise<HistoryFrameRecord[]> {
    const supabase = getSupabaseAdminClient(this.config);
    const safeLimit = Math.min(Math.max(1, limit), 100);
    const { data, error } = await supabase
      .from('truck_history')
      .select('*')
      .eq('truck_id', truckId)
      .order('updated_at', { ascending: false })
      .limit(safeLimit);

    if (error) {
      throw new Error(`Supabase getTruckHistory failed: ${error.message}`);
    }

    return ((data ?? []) as HistoryDbRow[]).map(mapHistoryRow);
  }

  async deleteTruck(truckId: string): Promise<DeleteTruckResult> {
    const supabase = getSupabaseAdminClient(this.config);
    const bucket = this.config.supabaseAdmin.bucket;
    const prefix = `trucks/${truckId}`;

    const [{ data: truckRow }, { data: historyRows }, { data: storageList }] = await Promise.all([
      supabase.from('trucks').select('image_path').eq('truck_id', truckId).maybeSingle(),
      supabase.from('truck_history').select('id, image_path').eq('truck_id', truckId),
      supabase.storage.from(bucket).list(prefix, { limit: 1000 }),
    ]);

    const pathsToDelete = new Set<string>();
    if (truckRow && typeof (truckRow as { image_path?: string }).image_path === 'string') {
      pathsToDelete.add((truckRow as { image_path: string }).image_path);
    }
    for (const row of (historyRows ?? []) as Array<{ image_path?: string }>) {
      if (row.image_path) {
        pathsToDelete.add(row.image_path);
      }
    }
    for (const item of storageList ?? []) {
      if (item.name && item.id) {
        pathsToDelete.add(`${prefix}/${item.name}`);
      }
    }

    const pathList = Array.from(pathsToDelete);
    for (let i = 0; i < pathList.length; i += 100) {
      const chunk = pathList.slice(i, i + 100);
      const { error: removeError } = await supabase.storage.from(bucket).remove(chunk);
      if (removeError) {
        throw new Error(`Supabase Storage delete failed: ${removeError.message}`);
      }
    }

    const { error: delError } = await supabase.from('trucks').delete().eq('truck_id', truckId);
    if (delError) {
      throw new Error(`Supabase deleteTruck failed: ${delError.message}`);
    }

    return {
      truckId,
      deletedFiles: pathList.length,
      deletedHistoryRows: (historyRows ?? []).length,
    };
  }
}
