export type SupportedImageType = 'image/jpeg' | 'image/png';

export interface UploadedFrame {
  buffer: Buffer;
  contentType: SupportedImageType;
  sizeBytes: number;
}

export interface FrameMetadata {
  capturedAt: number;
  rssi?: number;
  battery?: number;
}

export interface FrameSaveInput {
  truckId: string;
  frame: UploadedFrame;
  archive: boolean;
  metadata: FrameMetadata;
}

export interface LiveTruckRecord {
  truckId: string;
  imageUrl: string;
  archiveUrl?: string;
  isArchivedFrame?: boolean;
  updatedAt: number;
  capturedAt: number;
  seq: number;
  sizeBytes: number;
  contentType: SupportedImageType;
  rssi?: number;
  battery?: number;
}

export interface HistoryFrameRecord {
  id: string;
  truckId: string;
  imageUrl: string;
  updatedAt: number;
  capturedAt: number;
  sizeBytes: number;
  contentType: SupportedImageType;
  rssi?: number;
  battery?: number;
}

export interface TruckSnapshot {
  truckId: string;
  live: LiveTruckRecord | null;
}

export interface DeleteTruckResult {
  truckId: string;
  deletedFiles: number;
  deletedHistoryRows: number;
}

export interface FrameRepository {
  saveFrame(input: FrameSaveInput): Promise<LiveTruckRecord>;
  listTrucks(): Promise<TruckSnapshot[]>;
  getTruckHistory(truckId: string, limit: number): Promise<HistoryFrameRecord[]>;
  deleteTruck(truckId: string): Promise<DeleteTruckResult>;
}

export interface PublicSupabaseConfig {
  configured: boolean;
  url: string;
  anonKey: string;
  bucket: string;
}
