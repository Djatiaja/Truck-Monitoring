import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';

const LOCAL_OVERRIDE_KEY = 'truck_monitoring_supabase_config';
const SESSION_API_KEY = 'truck_monitoring_api_key';
const ONLINE_THRESHOLD_MS = 15_000;

const dotEl = document.getElementById('connectionDot');
const statusEl = document.getElementById('connectionStatus');
const truckSelectEl = document.getElementById('truckSelect');
const truckGridEl = document.getElementById('truckGrid');
const emptyStateEl = document.getElementById('emptyState');
const configToggleBtn = document.getElementById('configToggleBtn');
const configPanelEl = document.getElementById('configPanel');
const configInputEl = document.getElementById('supabaseConfigInput');
const saveConfigBtn = document.getElementById('saveConfigBtn');
const clearConfigBtn = document.getElementById('clearConfigBtn');

let currentTrucks = {};
const historyCache = new Map();
let activeChannel = null;
let supabaseClient = null;
let fallbackInterval = null;

function setStatus(state, text) {
  dotEl.classList.remove('connected', 'error');
  if (state === 'connected') dotEl.classList.add('connected');
  if (state === 'error') dotEl.classList.add('error');
  statusEl.textContent = text;
}

function formatBytes(bytes) {
  if (typeof bytes !== 'number') return '-';
  if (bytes < 1024) return `${bytes} B`;
  return `${(bytes / 1024).toFixed(1)} KB`;
}

function formatTime(ms) {
  if (!ms) return '-';
  return new Date(Number(ms)).toLocaleTimeString('id-ID');
}

function normalizeRow(row) {
  return {
    truckId: row.truck_id ?? row.truckId,
    imageUrl: row.image_url ?? row.imageUrl,
    isArchivedFrame: row.is_archived_frame ?? row.isArchivedFrame ?? false,
    updatedAt: Number(row.updated_at ?? row.updatedAt ?? 0),
    seq: Number(row.seq ?? 0),
    sizeBytes: Number(row.size_bytes ?? row.sizeBytes ?? 0),
    rssi: row.rssi !== null && row.rssi !== undefined ? Number(row.rssi) : undefined,
    battery: row.battery !== null && row.battery !== undefined ? Number(row.battery) : undefined,
  };
}

function syncTruckSelect(truckIds) {
  const previous = truckSelectEl.value;
  truckSelectEl.textContent = '';

  const allOpt = document.createElement('option');
  allOpt.value = '';
  allOpt.textContent = `Semua Truk (${truckIds.length})`;
  truckSelectEl.appendChild(allOpt);

  for (const id of truckIds) {
    const opt = document.createElement('option');
    opt.value = id;
    opt.textContent = id;
    truckSelectEl.appendChild(opt);
  }

  if (truckIds.includes(previous)) {
    truckSelectEl.value = previous;
  }
}

async function refreshHistoryIfNeeded(truckId, live) {
  if (!live?.isArchivedFrame) return;
  const cached = historyCache.get(truckId);
  if (cached && cached.seq === live.seq) return;

  try {
    const res = await fetch(`/api/trucks/${encodeURIComponent(truckId)}/history?limit=8`);
    if (!res.ok) return;
    const data = await res.json();
    historyCache.set(truckId, { seq: live.seq, items: data.history || [] });
    renderTrucks();
  } catch {
    // ignore transient fetch errors
  }
}

async function handleDeleteTruck(truckId) {
  let apiKey = sessionStorage.getItem(SESSION_API_KEY) || '';
  if (!apiKey) {
    apiKey = window.prompt(`Masukkan x-api-key untuk menghapus semua file & data ${truckId}:`) || '';
    if (!apiKey.trim()) return;
    sessionStorage.setItem(SESSION_API_KEY, apiKey.trim());
  }

  const res = await fetch(`/api/trucks/${encodeURIComponent(truckId)}`, {
    method: 'DELETE',
    headers: { 'x-api-key': apiKey.trim() },
  });

  if (res.status === 401) {
    sessionStorage.removeItem(SESSION_API_KEY);
    alert('API key tidak valid.');
    return;
  }

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    alert(err.error || 'Gagal menghapus data truk.');
    return;
  }

  delete currentTrucks[truckId];
  historyCache.delete(truckId);
  renderTrucks();
}

function renderTrucks() {
  const allIds = Object.keys(currentTrucks).sort();
  syncTruckSelect(allIds);

  const selectedFilter = truckSelectEl.value;
  const visibleIds = selectedFilter ? allIds.filter((id) => id === selectedFilter) : allIds;

  truckGridEl.textContent = '';

  if (visibleIds.length === 0) {
    emptyStateEl.classList.remove('hidden');
    return;
  }
  emptyStateEl.classList.add('hidden');

  const now = Date.now();

  for (const truckId of visibleIds) {
    const live = currentTrucks[truckId];
    if (!live) continue;

    const ageMs = now - (live.updatedAt || 0);
    const isOnline = ageMs <= ONLINE_THRESHOLD_MS;

    const card = document.createElement('article');
    card.className = 'truck-card';

    const header = document.createElement('div');
    header.className = 'card-header';

    const title = document.createElement('span');
    title.className = 'truck-title';
    title.textContent = truckId;

    const headerRight = document.createElement('div');
    headerRight.className = 'header-right';

    const badge = document.createElement('span');
    badge.className = `badge ${isOnline ? 'online' : 'stale'}`;
    badge.textContent = isOnline ? 'LIVE' : 'STALE';

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'btn-danger';
    delBtn.textContent = 'Hapus Data';
    delBtn.title = 'Hapus seluruh file Storage & baris tabel truk ini';
    delBtn.addEventListener('click', () => handleDeleteTruck(truckId));

    headerRight.append(badge, delBtn);
    header.append(title, headerRight);

    const frameWrapper = document.createElement('div');
    frameWrapper.className = 'frame-wrapper';

    const img = document.createElement('img');
    img.src = live.imageUrl;
    img.alt = `Frame terbaru ${truckId}`;
    img.loading = 'eager';
    frameWrapper.appendChild(img);

    const metaBar = document.createElement('div');
    metaBar.className = 'meta-bar';

    const metaItems = [
      `Seq #${live.seq ?? 0}`,
      `Update: ${formatTime(live.updatedAt)}`,
      `Ukuran: ${formatBytes(live.sizeBytes)}`,
    ];
    if (typeof live.rssi === 'number') metaItems.push(`RSSI: ${live.rssi} dBm`);
    if (typeof live.battery === 'number') metaItems.push(`Baterai: ${live.battery}V`);

    for (const item of metaItems) {
      const span = document.createElement('span');
      span.textContent = item;
      metaBar.appendChild(span);
    }

    card.append(header, frameWrapper, metaBar);

    const historyEntries = historyCache.get(truckId)?.items || [];
    if (historyEntries.length > 0) {
      const strip = document.createElement('div');
      strip.className = 'history-strip';

      for (const entry of historyEntries) {
        const link = document.createElement('a');
        link.href = entry.imageUrl;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        link.title = formatTime(entry.updatedAt);

        const thumb = document.createElement('img');
        thumb.src = entry.imageUrl;
        thumb.alt = `Arsip ${truckId}`;
        thumb.loading = 'lazy';

        link.appendChild(thumb);
        strip.appendChild(link);
      }

      card.appendChild(strip);
    }

    truckGridEl.appendChild(card);
  }
}

async function resolveSupabaseConfig() {
  const localRaw = localStorage.getItem(LOCAL_OVERRIDE_KEY);
  if (localRaw) {
    try {
      const parsed = JSON.parse(localRaw);
      if (parsed && parsed.url && parsed.anonKey) {
        configInputEl.value = JSON.stringify(parsed, null, 2);
        return { ...parsed, configured: true };
      }
    } catch {
      localStorage.removeItem(LOCAL_OVERRIDE_KEY);
    }
  }

  const res = await fetch('/api/config/public');
  const data = await res.json();
  return data.supabase;
}

async function startRealtime(supabaseConfig) {
  if (activeChannel && supabaseClient) {
    await supabaseClient.removeChannel(activeChannel);
    activeChannel = null;
  }
  if (fallbackInterval) {
    clearInterval(fallbackInterval);
    fallbackInterval = null;
  }

  supabaseClient = createClient(supabaseConfig.url, supabaseConfig.anonKey);

  const { data: initialRows, error } = await supabaseClient
    .from('trucks')
    .select('*')
    .order('updated_at', { ascending: false });

  if (error) {
    setStatus('error', `Gagal membaca Supabase: ${error.message}`);
    return;
  }

  const next = {};
  for (const row of initialRows || []) {
    const normalized = normalizeRow(row);
    next[normalized.truckId] = normalized;
    refreshHistoryIfNeeded(normalized.truckId, normalized);
  }
  currentTrucks = next;
  renderTrucks();

  activeChannel = supabaseClient
    .channel('trucks-live')
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'trucks' },
      (payload) => {
        if (payload.eventType === 'DELETE') {
          const oldId = payload.old?.truck_id;
          if (oldId) {
            delete currentTrucks[oldId];
            historyCache.delete(oldId);
            renderTrucks();
          }
          return;
        }

        if (payload.new) {
          const normalized = normalizeRow(payload.new);
          currentTrucks[normalized.truckId] = normalized;
          refreshHistoryIfNeeded(normalized.truckId, normalized);
          renderTrucks();
        }
      }
    )
    .subscribe((status) => {
      if (status === 'SUBSCRIBED') {
        setStatus('connected', 'Terhubung real-time ke Supabase');
      } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
        setStatus('error', `Koneksi Realtime bermasalah (${status})`);
      }
    });
}

function startApiPollingFallback() {
  if (fallbackInterval) clearInterval(fallbackInterval);
  setStatus('warn', 'SUPABASE_ANON_KEY belum diisi — mode polling /api/trucks (3 dtk)');

  const poll = async () => {
    try {
      const res = await fetch('/api/trucks');
      if (!res.ok) return;
      const data = await res.json();
      const map = {};
      for (const item of data.trucks || []) {
        if (item.live) {
          const normalized = normalizeRow(item.live);
          map[item.truckId] = normalized;
          refreshHistoryIfNeeded(item.truckId, normalized);
        }
      }
      currentTrucks = map;
      renderTrucks();
    } catch {
      // ignore transient poll errors
    }
  };

  poll();
  fallbackInterval = setInterval(poll, 3000);
}

async function init() {
  try {
    const cfg = await resolveSupabaseConfig();
    if (cfg && cfg.configured && cfg.url && cfg.anonKey) {
      await startRealtime(cfg);
    } else {
      startApiPollingFallback();
    }
  } catch (err) {
    console.error(err);
    setStatus('error', 'Gagal memuat konfigurasi');
  }
}

truckSelectEl.addEventListener('change', renderTrucks);
setInterval(renderTrucks, 5000);

configToggleBtn.addEventListener('click', () => {
  configPanelEl.classList.toggle('hidden');
});

saveConfigBtn.addEventListener('click', async () => {
  try {
    const parsed = JSON.parse(configInputEl.value);
    localStorage.setItem(LOCAL_OVERRIDE_KEY, JSON.stringify(parsed));
    configPanelEl.classList.add('hidden');
    await init();
  } catch {
    alert('Format JSON konfigurasi Supabase tidak valid.');
  }
});

clearConfigBtn.addEventListener('click', async () => {
  localStorage.removeItem(LOCAL_OVERRIDE_KEY);
  configInputEl.value = '';
  configPanelEl.classList.add('hidden');
  await init();
});

init();
