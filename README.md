# Truck Monitoring Backend (Express.js + TypeScript + Vercel + Supabase)

Backend API untuk menerima unggahan foto sequence dari **ESP32-CAM**, menyimpannya ke **Supabase Storage** (file live lama otomatis dihapus ketika frame baru tiba, dan dapat dihapus seluruhnya via endpoint `DELETE` setelah selesai), serta mencatat metadata real-time di **Supabase Postgres + Realtime** agar dapat dipantau langsung melalui website viewer.

## Arsitektur Singkat

1. **ESP32-CAM** mengirim `POST /api/trucks/:truckId/frame` (raw `image/jpeg` atau `multipart/form-data`) dengan header `x-api-key`.
2. **Express API (Vercel Serverless)** memvalidasi API key, `truckId`, ukuran file, serta magic bytes gambar (JPEG/PNG).
3. **Supabase Storage** menyimpan file gambar sementara (`trucks/{truckId}/live-...` atau `archive-...`). Bila mode live (`archive=false`) dan `AUTO_DELETE_PREVIOUS_LIVE_FILE=true`, file live sebelumnya otomatis dihapus setelah database ter-update.
4. **Supabase Postgres** memperbarui tabel `public.trucks` secara atomik via RPC `upsert_truck_frame` (`seq` increment + URL gambar terbaru) dan opsional `public.truck_history`.
5. **Web Viewer** (`public/index.html`) mendengarkan perubahan tabel `public.trucks` via **Supabase Realtime** (`postgres_changes`) secara real-time.

## Endpoint API

| Method | Path | Auth | Keterangan |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/health` | Publik | Health check server & status konfigurasi Supabase |
| `GET` | `/api/config/public` | Publik | Konfigurasi `url`, `anonKey`, dan `bucket` untuk frontend viewer |
| `POST` | `/api/trucks/:truckId/frame` | `x-api-key` | Terima frame gambar (raw binary atau multipart) |
| `DELETE` | `/api/trucks/:truckId` | `x-api-key` | Hapus semua file Storage & baris tabel truk setelah selesai |
| `GET` | `/api/trucks` | Publik | Daftar status live semua truk |
| `GET` | `/api/trucks/:truckId/history?limit=20` | Publik | Daftar arsip frame terbaru untuk truk tertentu |

### Header / Query Opsional pada `POST /api/trucks/:truckId/frame`
- `x-api-key: <KEY>` (atau `Authorization: Bearer <KEY>`) — **Wajib**
- `x-archive: true|false` atau query `?archive=true|false` — Override `ENABLE_ARCHIVE_DEFAULT`
- `x-rssi: -62` — Kekuatan sinyal WiFi ESP32 (opsional)
- `x-battery: 4.12` — Tegangan baterai dalam Volt (opsional)
- `x-captured-at: 1733322000000` — Timestamp unix ms dari perangkat (opsional)

## Setup Supabase (Sekali Jalan)

1. Buat project baru di [Supabase](https://supabase.com).
2. Buka **SQL Editor**, salin seluruh isi [supabase/schema.sql](supabase/schema.sql), lalu klik **Run**. Script ini otomatis membuat tabel `trucks`, `truck_history`, fungsi RPC `upsert_truck_frame`, RLS policies, mengaktifkan Realtime, dan membuat bucket publik `truck-frames`.
3. Buka **Project Settings -> API** untuk menyalin `Project URL`, `anon public key`, dan `service_role secret key`.

## Setup Lokal

1. Salin `.env.example` menjadi `.env`:
   ```bash
   cp .env.example .env
   ```
2. Isi `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_ANON_KEY`, dan `ESP32_API_KEYS`.
3. Jalankan server pengembangan:
   ```bash
   npm install
   npm run dev
   ```
4. Buka `http://localhost:3000` untuk melihat Web Viewer.

## Uji Kirim & Hapus Foto dengan `curl`

```bash
# Upload frame sementara (otomatis menghapus file live sebelumnya)
curl -X POST "http://localhost:3000/api/trucks/truck-01/frame" \
  -H "x-api-key: dev-esp32-secret-key-change-me" \
  -H "Content-Type: image/jpeg" \
  --data-binary "@sample.jpg"

# Hapus seluruh file Storage & data tabel truk setelah monitoring selesai
curl -X DELETE "http://localhost:3000/api/trucks/truck-01" \
  -H "x-api-key: dev-esp32-secret-key-change-me"
```

## Deploy ke Vercel

1. Masukkan seluruh environment variables dari `.env.example` di **Vercel Project Settings -> Environment Variables**.
2. Jalankan deploy via CLI atau hubungkan repository Git ke Vercel:
   ```bash
   vercel --prod
   ```
3. Perbarui `SERVER_URL` dan `API_KEY` pada `esp32/truck_cam_uploader/truck_cam_uploader.ino`, lalu flash ke ESP32-CAM.
