import assert from 'node:assert/strict';
import test from 'node:test';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { loadConfig, type AppConfig } from '../src/config/env.js';
import type {
  DeleteTruckResult,
  FrameRepository,
  FrameSaveInput,
  HistoryFrameRecord,
  LiveTruckRecord,
  TruckSnapshot,
} from '../src/types/truck.js';
import {
  detectImageContentType,
  isValidTruckId,
  parseBooleanFlag,
  parseOptionalNumber,
} from '../src/utils/validators.js';

const VALID_JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);
const VALID_PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);

class InMemoryFrameRepository implements FrameRepository {
  public readonly savedInputs: FrameSaveInput[] = [];
  public readonly activeFiles = new Map<string, Set<string>>();
  private readonly liveByTruck = new Map<string, LiveTruckRecord>();
  private readonly historyByTruck = new Map<string, HistoryFrameRecord[]>();

  async saveFrame(input: FrameSaveInput): Promise<LiveTruckRecord> {
    this.savedInputs.push(input);
    const prev = this.liveByTruck.get(input.truckId);
    const seq = (prev?.seq ?? 0) + 1;
    const now = Date.now();
    const prefix = input.archive ? 'archive' : 'live';
    const imageUrl = `https://demo.supabase.co/storage/v1/object/public/truck-frames/trucks/${input.truckId}/${prefix}-${seq}.jpg`;

    const truckFiles = this.activeFiles.get(input.truckId) ?? new Set<string>();
    if (prev && !prev.isArchivedFrame) {
      truckFiles.delete(prev.imageUrl);
    }
    truckFiles.add(imageUrl);
    this.activeFiles.set(input.truckId, truckFiles);

    const record: LiveTruckRecord = {
      truckId: input.truckId,
      imageUrl,
      archiveUrl: input.archive ? imageUrl : undefined,
      isArchivedFrame: input.archive,
      updatedAt: now,
      capturedAt: input.metadata.capturedAt,
      seq,
      sizeBytes: input.frame.sizeBytes,
      contentType: input.frame.contentType,
      rssi: input.metadata.rssi,
      battery: input.metadata.battery,
    };

    this.liveByTruck.set(input.truckId, record);

    if (input.archive) {
      const existing = this.historyByTruck.get(input.truckId) ?? [];
      existing.unshift({
        id: `hist-${seq}`,
        truckId: input.truckId,
        imageUrl,
        updatedAt: now,
        capturedAt: input.metadata.capturedAt,
        sizeBytes: input.frame.sizeBytes,
        contentType: input.frame.contentType,
        rssi: input.metadata.rssi,
        battery: input.metadata.battery,
      });
      this.historyByTruck.set(input.truckId, existing);
    }

    return record;
  }

  async listTrucks(): Promise<TruckSnapshot[]> {
    return Array.from(this.liveByTruck.entries()).map(([truckId, live]) => ({
      truckId,
      live,
    }));
  }

  async getTruckHistory(truckId: string, limit: number): Promise<HistoryFrameRecord[]> {
    const items = this.historyByTruck.get(truckId) ?? [];
    return items.slice(0, limit);
  }

  async deleteTruck(truckId: string): Promise<DeleteTruckResult> {
    const files = this.activeFiles.get(truckId);
    const deletedFiles = files ? files.size : 0;
    const history = this.historyByTruck.get(truckId);
    const deletedHistoryRows = history ? history.length : 0;

    this.activeFiles.delete(truckId);
    this.liveByTruck.delete(truckId);
    this.historyByTruck.delete(truckId);

    return { truckId, deletedFiles, deletedHistoryRows };
  }
}

function makeTestConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  return {
    port: 3000,
    nodeEnv: 'test',
    esp32ApiKeys: ['secret-esp32-key', 'backup-key'],
    maxFrameBytes: 1024,
    enableArchiveDefault: false,
    autoDeletePreviousLiveFile: true,
    archiveRetentionCount: 50,
    corsOrigins: '*',
    supabaseAdmin: {
      url: 'https://demo.supabase.co',
      serviceRoleKey: 'service-role-key',
      bucket: 'truck-frames',
      configured: true,
    },
    supabasePublic: {
      configured: true,
      url: 'https://demo.supabase.co',
      anonKey: 'anon-public-key',
      bucket: 'truck-frames',
    },
    ...overrides,
  };
}

test('validators handle truckId, flags, numbers, and image magic bytes', () => {
  assert.equal(isValidTruckId('truck-01_A'), true);
  assert.equal(isValidTruckId('bad..id'), false);
  assert.equal(isValidTruckId(''), false);

  assert.equal(parseBooleanFlag('true'), true);
  assert.equal(parseBooleanFlag('1'), true);
  assert.equal(parseBooleanFlag('FALSE'), false);
  assert.equal(parseBooleanFlag('maybe'), undefined);

  assert.equal(parseOptionalNumber('-64'), -64);
  assert.equal(parseOptionalNumber('not-a-number'), undefined);

  assert.equal(detectImageContentType(VALID_JPEG), 'image/jpeg');
  assert.equal(detectImageContentType(VALID_PNG), 'image/png');
  assert.equal(detectImageContentType(Buffer.from('hello world')), null);
});

test('loadConfig parses Supabase URL, keys, bucket, and trailing slash normalization', () => {
  const cfg = loadConfig({
    ESP32_API_KEYS: 'k1, k2',
    SUPABASE_URL: 'https://myproj.supabase.co/',
    SUPABASE_SERVICE_ROLE_KEY: 'srv-key',
    SUPABASE_ANON_KEY: 'anon-key',
    SUPABASE_STORAGE_BUCKET: 'custom-bucket',
  });

  assert.deepEqual(cfg.esp32ApiKeys, ['k1', 'k2']);
  assert.equal(cfg.supabaseAdmin.url, 'https://myproj.supabase.co');
  assert.equal(cfg.supabaseAdmin.bucket, 'custom-bucket');
  assert.equal(cfg.supabaseAdmin.configured, true);
  assert.equal(cfg.supabasePublic.configured, true);
});

test('GET /api/health and /api/config/public return expected metadata', async () => {
  const repo = new InMemoryFrameRepository();
  const app = createApp({ config: makeTestConfig(), repository: repo });

  const healthRes = await request(app).get('/api/health');
  assert.equal(healthRes.status, 200);
  assert.equal(healthRes.body.ok, true);
  assert.equal(healthRes.body.supabaseConfigured, true);
  assert.equal(healthRes.body.bucket, 'truck-frames');

  const cfgRes = await request(app).get('/api/config/public');
  assert.equal(cfgRes.status, 200);
  assert.equal(cfgRes.body.supabase.url, 'https://demo.supabase.co');
  assert.equal(cfgRes.body.supabase.anonKey, 'anon-public-key');
});

test('POST /api/trucks/:truckId/frame enforces API key authentication and valid truckId', async () => {
  const repo = new InMemoryFrameRepository();
  const app = createApp({ config: makeTestConfig(), repository: repo });

  const noKey = await request(app)
    .post('/api/trucks/truck-01/frame')
    .set('Content-Type', 'image/jpeg')
    .send(VALID_JPEG);
  assert.equal(noKey.status, 401);

  const wrongKey = await request(app)
    .post('/api/trucks/truck-01/frame')
    .set('x-api-key', 'wrong-key')
    .set('Content-Type', 'image/jpeg')
    .send(VALID_JPEG);
  assert.equal(wrongKey.status, 401);

  const badTruck = await request(app)
    .post('/api/trucks/truck.invalid/frame')
    .set('x-api-key', 'secret-esp32-key')
    .set('Content-Type', 'image/jpeg')
    .send(VALID_JPEG);
  assert.equal(badTruck.status, 400);
});

test('POST /api/trucks/:truckId/frame rejects non-image, empty, and oversized payloads', async () => {
  const repo = new InMemoryFrameRepository();
  const app = createApp({ config: makeTestConfig({ maxFrameBytes: 64 }), repository: repo });

  const badMime = await request(app)
    .post('/api/trucks/truck-01/frame')
    .set('x-api-key', 'secret-esp32-key')
    .set('Content-Type', 'application/json')
    .send({ hello: 'world' });
  assert.equal(badMime.status, 415);

  const emptyRaw = await request(app)
    .post('/api/trucks/truck-01/frame')
    .set('x-api-key', 'secret-esp32-key')
    .set('Content-Type', 'image/jpeg')
    .send(Buffer.alloc(0));
  assert.equal(emptyRaw.status, 400);

  const spoofedJpeg = await request(app)
    .post('/api/trucks/truck-01/frame')
    .set('x-api-key', 'secret-esp32-key')
    .set('Content-Type', 'image/jpeg')
    .send(Buffer.from('not-actually-a-jpeg'));
  assert.equal(spoofedJpeg.status, 415);

  const tooBig = await request(app)
    .post('/api/trucks/truck-01/frame')
    .set('x-api-key', 'secret-esp32-key')
    .set('Content-Type', 'image/jpeg')
    .send(Buffer.concat([VALID_JPEG, Buffer.alloc(100)]));
  assert.equal(tooBig.status, 413);
});

test('POST raw/multipart updates Supabase frames and DELETE /api/trucks/:truckId cleans up all files', async () => {
  const repo = new InMemoryFrameRepository();
  const app = createApp({ config: makeTestConfig(), repository: repo });

  const firstRes = await request(app)
    .post('/api/trucks/truck-01/frame')
    .set('Authorization', 'Bearer backup-key')
    .set('Content-Type', 'image/jpeg')
    .set('x-rssi', '-61')
    .set('x-battery', '4.08')
    .set('x-captured-at', '1733322000000')
    .send(VALID_JPEG);

  assert.equal(firstRes.status, 201);
  assert.equal(firstRes.body.seq, 1);
  assert.equal(firstRes.body.archived, false);
  assert.equal(repo.activeFiles.get('truck-01')?.size, 1);

  const secondRes = await request(app)
    .post('/api/trucks/truck-01/frame')
    .set('x-api-key', 'secret-esp32-key')
    .set('Content-Type', 'image/jpeg')
    .send(VALID_JPEG);

  assert.equal(secondRes.status, 201);
  assert.equal(secondRes.body.seq, 2);
  assert.equal(repo.activeFiles.get('truck-01')?.size, 1);

  const multiRes = await request(app)
    .post('/api/trucks/truck-01/frame?archive=true')
    .set('x-api-key', 'secret-esp32-key')
    .attach('image', VALID_PNG, { filename: 'cam.png', contentType: 'image/png' });

  assert.equal(multiRes.status, 201);
  assert.equal(multiRes.body.seq, 3);
  assert.equal(multiRes.body.archived, true);
  assert.ok(typeof multiRes.body.archiveUrl === 'string');

  const histRes = await request(app).get('/api/trucks/truck-01/history?limit=10');
  assert.equal(histRes.status, 200);
  assert.equal(histRes.body.count, 1);

  const unauthDel = await request(app).delete('/api/trucks/truck-01');
  assert.equal(unauthDel.status, 401);

  const delRes = await request(app)
    .delete('/api/trucks/truck-01')
    .set('x-api-key', 'secret-esp32-key');

  assert.equal(delRes.status, 200);
  assert.equal(delRes.body.ok, true);
  assert.equal(delRes.body.deletedFiles, 1);
  assert.equal(delRes.body.deletedHistoryRows, 1);

  const listAfterDel = await request(app).get('/api/trucks');
  assert.equal(listAfterDel.status, 200);
  assert.equal(listAfterDel.body.count, 0);
});

test('POST /api/trucks/:truckId/frame respects archive=false override and returns 503 when Supabase unconfigured', async () => {
  const repo = new InMemoryFrameRepository();
  const appWithArchiveDefault = createApp({
    config: makeTestConfig({ enableArchiveDefault: true }),
    repository: repo,
  });

  const overrideRes = await request(appWithArchiveDefault)
    .post('/api/trucks/truck-02/frame?archive=false')
    .set('x-api-key', 'secret-esp32-key')
    .set('Content-Type', 'image/jpeg')
    .send(VALID_JPEG);

  assert.equal(overrideRes.status, 201);
  assert.equal(overrideRes.body.archived, false);

  const unconfiguredApp = createApp({
    config: makeTestConfig({
      supabaseAdmin: {
        url: '',
        serviceRoleKey: '',
        bucket: 'truck-frames',
        configured: false,
      },
    }),
  });

  const unconfiguredRes = await request(unconfiguredApp)
    .post('/api/trucks/truck-02/frame')
    .set('x-api-key', 'secret-esp32-key')
    .set('Content-Type', 'image/jpeg')
    .send(VALID_JPEG);

  assert.equal(unconfiguredRes.status, 503);

  const viewerRes = await request(unconfiguredApp).get('/');
  assert.equal(viewerRes.status, 200);
  assert.match(viewerRes.text, /Truck Monitoring/);
});
