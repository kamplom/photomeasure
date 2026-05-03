import { defineStore } from 'pinia';
import { ref, computed, watch } from 'vue';

export type Mode = 'idle' | 'image-loaded' | 'detecting' | 'corners-confirmed' | 'measuring' | 'results';
export type PaperSize = 'A4' | 'letter';

export interface Point {
  x: number;
  y: number;
}

export interface Measurement {
  id: string;
  label: string;
  start: Point;
  end: Point;
  distanceMm: number;
  color: string;
}

const COLOR_PALETTE = [
  '#3b82f6', // blue
  '#10b981', // green
  '#ef4444', // red
  '#f59e0b', // amber
  '#8b5cf6', // violet
  '#ec4899', // pink
  '#06b6d4', // cyan
];

export const paperDimensions: Record<PaperSize, { width: number; height: number }> = {
  A4: { width: 210, height: 297 },
  letter: { width: 215.9, height: 279.4 },
};

const STORAGE_KEY = 'measureToolState';
const IDB_NAME = 'measureToolAssets';
const IDB_VERSION = 2;
const IDB_STORE = 'images';
const IDB_STORE_STATES = 'workspaceStates';
const IDB_STORE_META = 'workspaceMeta';
const IDB_MARKER = '__idb__';
const ORIGINAL_IMAGE_KEY = 'originalImage';
const CORRECTED_IMAGE_KEY = 'correctedImage';
const WORKSPACE_PARAM = 'ws';
const MAX_WORKSPACES = 10;
const MAX_WORKSPACE_NAME_LENGTH = 20;

interface WorkspaceMeta {
  id: string;
  name: string;
  updatedAt: number;
  thumbnail?: string | null;
  measurementCount?: number;
}

interface WorkspaceStateRecord {
  id: string;
  state: StoredState;
}

interface StoredState {
  paperSize: PaperSize;
  measurements: Measurement[];
  imageSrc: string | null;
  corners: Point[];
  flattenedCorners: Point[];
  pixelPerMm: number | null;
  perspectiveMatrix: number[] | null;
  fullPerspectiveMatrix: number[] | null;
  fullPerspectiveMatrixInv: number[] | null;
  lensK1: number;
  lensCorrectionEnabled?: boolean;
  correctedImageSrc: string | null;
  showCorrected: boolean;
}

interface WorkspaceExportPayload {
  version: 1;
  exportedAt: string;
  workspaceId: string;
  meta: WorkspaceMeta | null;
  stateRecord: WorkspaceStateRecord | null;
  originalImage: string | null;
  correctedImage: string | null;
}

interface ImportWorkspaceOptions {
  replaceWorkspaceId?: string;
}

interface WorkspaceImportResult {
  id: string | null;
  error: string | null;
}

export const useMeasureStore = defineStore('measure', () => {
  const workspaceId = ref('default');
  const workspaceList = ref<WorkspaceMeta[]>([]);
  const workspaceName = ref('Workspace');
  const workspaceChooserOpen = ref(false);
  const workspaceReady = ref(false);
  const isReadOnly = ref(false);
  const lockStatus = ref<'acquiring' | 'owner' | 'readonly' | 'none'>('none');
  const instanceId = generateWorkspaceId();
  const imageEl = ref<HTMLImageElement | null>(null);
  const imageSrc = ref<string | null>(null);
  const corners = ref<Point[]>([]);
  const flattenedCorners = ref<Point[]>([]);
  const paperSize = ref<PaperSize>('A4');
  const pixelPerMm = ref<number | null>(null);
  const mode = ref<Mode>('idle');
  const measurements = ref<Measurement[]>([]);
  const activeMeasurement = ref<Measurement | null>(null);
  const perspectiveMatrix = ref<number[] | null>(null);
  const fullPerspectiveMatrix = ref<number[] | null>(null);
  const fullPerspectiveMatrixInv = ref<number[] | null>(null);
  const lensK1 = ref(0);
  const lensCorrectionEnabled = ref(false);
  const correctedImageData = ref<ImageData | null>(null);
  const correctedImageSrc = ref<string | null>(null);
  const showCorrected = ref(false);
  const pendingCorrectedRestore = ref(false);
  const hoveredMeasurementId = ref<string | null>(null);
  const selectedMeasurementId = ref<string | null>(null);
  const hydrationComplete = ref(false);

  const calibrated = computed(() => pixelPerMm.value !== null);
  const canMeasure = computed(() => calibrated.value && mode.value === 'measuring');
  const hasCorrectedImage = computed(() => !!correctedImageData.value || !!correctedImageSrc.value);
  let lockChannel: BroadcastChannel | null = null;
  let lockHeartbeatTimer: number | null = null;

  function generateWorkspaceId(): string {
    if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
      return crypto.randomUUID();
    }
    return `ws-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  }

  function resolveWorkspaceId(): string | null {
    if (typeof window === 'undefined') return 'default';
    const url = new URL(window.location.href);
    const fromUrl = url.searchParams.get(WORKSPACE_PARAM);
    return fromUrl;
  }

  function scopedAssetKey(baseKey: string): string {
    return `${baseKey}:${workspaceId.value}`;
  }

  function defaultWorkspaceName(id: string): string {
    return id.slice(0, 8);
  }

  function workspaceNameFromFilename(filename: string): string {
    const base = filename.replace(/\.[^.]+$/, '').trim();
    if (!base) return '';
    return base
      .replace(/[\u0000-\u001f\u007f]/g, '')
      .slice(0, MAX_WORKSPACE_NAME_LENGTH);
  }

  function setWorkspaceInUrl(id: string, reload = true) {
    if (typeof window === 'undefined') return;
    const url = new URL(window.location.href);
    url.searchParams.set(WORKSPACE_PARAM, id);
    const next = `${url.pathname}${url.search}${url.hash}`;
    if (reload) {
      window.location.replace(next);
    } else {
      window.history.replaceState({}, '', next);
    }
  }

  async function idbGetAll(storeName: string): Promise<any[]> {
    const db = await openAssetsDb();
    if (!db) return [];
    return new Promise((resolve) => {
      const tx = db.transaction(storeName, 'readonly');
      const store = tx.objectStore(storeName);
      const request = store.getAll();
      request.onsuccess = () => resolve(Array.isArray(request.result) ? request.result : []);
      request.onerror = () => resolve([]);
      tx.oncomplete = () => db.close();
      tx.onerror = () => db.close();
      tx.onabort = () => db.close();
    });
  }

  async function refreshWorkspaceList() {
    const all = await idbGetAll(IDB_STORE_META) as WorkspaceMeta[];
    workspaceList.value = all
      .filter((m) => !!m?.id)
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, MAX_WORKSPACES);
  }

  async function pruneWorkspaces() {
    const all = await idbGetAll(IDB_STORE_META) as WorkspaceMeta[];
    const sorted = all
      .filter((m) => !!m?.id)
      .sort((a, b) => b.updatedAt - a.updatedAt);
    const drop = sorted.slice(MAX_WORKSPACES);
    for (const meta of drop) {
      await idbDelete(meta.id, IDB_STORE_META);
      await idbDelete(meta.id, IDB_STORE_STATES);
      await idbDelete(`${ORIGINAL_IMAGE_KEY}:${meta.id}`);
      await idbDelete(`${CORRECTED_IMAGE_KEY}:${meta.id}`);
    }
  }

  function stopWorkspaceLock() {
    if (lockHeartbeatTimer !== null) {
      window.clearInterval(lockHeartbeatTimer);
      lockHeartbeatTimer = null;
    }
    if (lockChannel) {
      lockChannel.close();
      lockChannel = null;
    }
    lockStatus.value = 'none';
    isReadOnly.value = false;
  }

  function canWrite(): boolean {
    if (!isReadOnly.value) return true;
    console.warn('[lock] Workspace readonly in this tab. Open different workspace or close other tab.');
    return false;
  }

  async function createWorkspace() {
    const id = generateWorkspaceId();
    workspaceName.value = id;
    return id;
  }

  function openWorkspace(id: string) {
    setWorkspaceInUrl(id);
  }

  function setWorkspaceChooserOpen(open: boolean) {
    workspaceChooserOpen.value = open;
  }

  async function renameCurrentWorkspace(name: string) {
    if (!canWrite()) return;
    const trimmed = name.trim().slice(0, MAX_WORKSPACE_NAME_LENGTH);
    if (!trimmed) return;
    workspaceName.value = trimmed;
    const now = Date.now();
    await idbSet(workspaceId.value, { id: workspaceId.value, name: trimmed, updatedAt: now } satisfies WorkspaceMeta, IDB_STORE_META);
    await refreshWorkspaceList();
  }

  async function deleteWorkspace(id: string) {
    await idbDelete(id, IDB_STORE_META);
    await idbDelete(id, IDB_STORE_STATES);
    await idbDelete(`${ORIGINAL_IMAGE_KEY}:${id}`);
    await idbDelete(`${CORRECTED_IMAGE_KEY}:${id}`);
    await refreshWorkspaceList();
  }

  async function duplicateWorkspace(id: string): Promise<string | null> {
    const payload = await buildWorkspaceExportPayload(id);
    if (!payload?.stateRecord?.state) return null;
    const sourceName = payload.meta?.name?.trim() || 'Workspace';
    const nextName = `${sourceName} Copy`.slice(0, MAX_WORKSPACE_NAME_LENGTH);
    const cloned = JSON.parse(JSON.stringify(payload));
    cloned.meta = { ...(cloned.meta || {}), name: nextName };
    const imported = await importWorkspaceFromJson(JSON.stringify(cloned));
    return imported.id;
  }

  async function buildWorkspaceExportPayload(id: string): Promise<WorkspaceExportPayload | null> {
    const meta = await idbGet(id, IDB_STORE_META) as WorkspaceMeta | null;
    const stateRecord = await idbGet(id, IDB_STORE_STATES) as WorkspaceStateRecord | null;
    if (!stateRecord?.state) return null;

    const state = stateRecord.state;
    const originalImage = state.imageSrc === IDB_MARKER
      ? await idbGet(`${ORIGINAL_IMAGE_KEY}:${id}`)
      : state.imageSrc;
    const correctedImage = state.correctedImageSrc === IDB_MARKER
      ? await idbGet(`${CORRECTED_IMAGE_KEY}:${id}`)
      : state.correctedImageSrc;

    return {
      version: 1,
      exportedAt: new Date().toISOString(),
      workspaceId: id,
      meta: meta || null,
      stateRecord,
      originalImage: typeof originalImage === 'string' ? originalImage : null,
      correctedImage: typeof correctedImage === 'string' ? correctedImage : null,
    };
  }

  async function exportWorkspaceAsJson(id: string): Promise<string | null> {
    const payload = await buildWorkspaceExportPayload(id);
    if (!payload) return null;
    return JSON.stringify(payload, null, 2);
  }

  async function importWorkspaceFromJson(json: string, options: ImportWorkspaceOptions = {}): Promise<WorkspaceImportResult> {
    let parsed: any = null;
    try {
      parsed = JSON.parse(json);
    } catch {
      return {
        id: null,
        error: 'Invalid JSON file. Export a workspace again and retry.',
      };
    }

    if (parsed?.version !== 1) {
      return {
        id: null,
        error: 'Unsupported workspace file version. Please export using this app version.',
      };
    }

    const sourceState = parsed?.stateRecord?.state as StoredState | undefined;
    if (!sourceState) {
      return {
        id: null,
        error: 'Workspace state is missing in this file.',
      };
    }

    const cornersOk = Array.isArray(sourceState.corners);
    const measurementsOk = Array.isArray(sourceState.measurements);
    const paperSizeOk = sourceState.paperSize === 'A4' || sourceState.paperSize === 'letter';
    if (!paperSizeOk || !cornersOk || !measurementsOk) {
      return {
        id: null,
        error: 'Workspace file is invalid (paper/corners/measurements fields are malformed).',
      };
    }

    const targetId = options.replaceWorkspaceId || generateWorkspaceId();
    const nameCandidate = typeof parsed?.meta?.name === 'string' ? parsed.meta.name : '';
    const nextName = (nameCandidate.trim() || 'Imported Workspace').slice(0, MAX_WORKSPACE_NAME_LENGTH);

    const state: StoredState = JSON.parse(JSON.stringify(sourceState));

    const originalFromPayload = typeof parsed?.originalImage === 'string' ? parsed.originalImage : null;
    const correctedFromPayload = typeof parsed?.correctedImage === 'string' ? parsed.correctedImage : null;

    const originalInline = typeof state.imageSrc === 'string' && state.imageSrc !== IDB_MARKER ? state.imageSrc : null;
    const correctedInline = typeof state.correctedImageSrc === 'string' && state.correctedImageSrc !== IDB_MARKER ? state.correctedImageSrc : null;

    const originalImage = originalFromPayload || originalInline;
    const correctedImage = correctedFromPayload || correctedInline;

    if (originalImage) {
      await idbSet(`${ORIGINAL_IMAGE_KEY}:${targetId}`, originalImage);
      state.imageSrc = IDB_MARKER;
    } else {
      state.imageSrc = null;
      await idbDelete(`${ORIGINAL_IMAGE_KEY}:${targetId}`);
    }

    if (correctedImage) {
      await idbSet(`${CORRECTED_IMAGE_KEY}:${targetId}`, correctedImage);
      state.correctedImageSrc = IDB_MARKER;
    } else {
      state.correctedImageSrc = null;
      await idbDelete(`${CORRECTED_IMAGE_KEY}:${targetId}`);
    }

    const now = Date.now();
    await idbSet(targetId, { id: targetId, state } satisfies WorkspaceStateRecord, IDB_STORE_STATES);
    await idbSet(targetId, {
      id: targetId,
      name: nextName,
      updatedAt: now,
      thumbnail: originalImage,
      measurementCount: Array.isArray(state.measurements) ? state.measurements.length : 0,
    } satisfies WorkspaceMeta, IDB_STORE_META);
    await pruneWorkspaces();
    await refreshWorkspaceList();
    return { id: targetId, error: null };
  }

  function startWorkspaceLock() {
    if (typeof window === 'undefined') return;
    stopWorkspaceLock();
    lockStatus.value = 'acquiring';
    lockChannel = new BroadcastChannel(`measure-lock:${workspaceId.value}`);

    lockChannel.onmessage = (event) => {
      const msg = event.data as { type: string; from: string };
      if (!msg || msg.from === instanceId) return;

      if (msg.type === 'who-has-lock' && lockStatus.value === 'owner') {
        lockChannel?.postMessage({ type: 'owner-response', from: instanceId });
      }

      if (msg.type === 'owner-response' && lockStatus.value !== 'owner') {
        lockStatus.value = 'readonly';
        isReadOnly.value = true;
      }

      if (msg.type === 'lock-claim') {
        if (lockStatus.value === 'owner') {
          const keepOwner = instanceId < msg.from;
          if (!keepOwner) {
            lockStatus.value = 'readonly';
            isReadOnly.value = true;
          } else {
            lockChannel?.postMessage({ type: 'owner-response', from: instanceId });
          }
        } else {
          lockStatus.value = 'readonly';
          isReadOnly.value = true;
        }
      }
    };

    lockChannel.postMessage({ type: 'who-has-lock', from: instanceId });
    window.setTimeout(() => {
      if (!lockChannel) return;
      if (lockStatus.value === 'acquiring') {
        lockStatus.value = 'owner';
        isReadOnly.value = false;
        lockChannel.postMessage({ type: 'lock-claim', from: instanceId });
        lockHeartbeatTimer = window.setInterval(() => {
          lockChannel?.postMessage({ type: 'heartbeat', from: instanceId });
        }, 1000);
      }
    }, 180);
  }

  async function openAssetsDb(): Promise<IDBDatabase | null> {
    if (typeof window === 'undefined' || !('indexedDB' in window)) return null;
    return new Promise((resolve) => {
      const request = window.indexedDB.open(IDB_NAME, IDB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE);
        }
        if (!db.objectStoreNames.contains(IDB_STORE_STATES)) {
          db.createObjectStore(IDB_STORE_STATES, { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains(IDB_STORE_META)) {
          db.createObjectStore(IDB_STORE_META, { keyPath: 'id' });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
    });
  }

  async function idbGet(key: string, storeName = IDB_STORE): Promise<any> {
    const db = await openAssetsDb();
    if (!db) return null;
    return new Promise((resolve) => {
      const tx = db.transaction(storeName, 'readonly');
      const store = tx.objectStore(storeName);
      const request = store.get(key);
      request.onsuccess = () => {
        resolve(request.result ?? null);
      };
      request.onerror = () => resolve(null);
      tx.oncomplete = () => db.close();
      tx.onerror = () => db.close();
      tx.onabort = () => db.close();
    });
  }

  async function idbSet(key: string, value: any, storeName = IDB_STORE): Promise<boolean> {
    const db = await openAssetsDb();
    if (!db) return false;
    return new Promise((resolve) => {
      const tx = db.transaction(storeName, 'readwrite');
      if (storeName === IDB_STORE) {
        tx.objectStore(storeName).put(value, key);
      } else {
        const plain = JSON.parse(JSON.stringify(value));
        tx.objectStore(storeName).put(plain);
      }
      tx.oncomplete = () => {
        db.close();
        resolve(true);
      };
      tx.onerror = () => {
        db.close();
        resolve(false);
      };
      tx.onabort = () => {
        db.close();
        resolve(false);
      };
    });
  }

  async function idbDelete(key: string, storeName = IDB_STORE): Promise<void> {
    const db = await openAssetsDb();
    if (!db) return;
    await new Promise<void>((resolve) => {
      const tx = db.transaction(storeName, 'readwrite');
      tx.objectStore(storeName).delete(key);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
      tx.onabort = () => {
        db.close();
        resolve();
      };
    });
  }

  async function resolvePersistedImage(value: string | null | undefined, key: string): Promise<string | null> {
    if (!value) return null;
    if (value !== IDB_MARKER) return value;
    const fromIdb = await idbGet(key);
    const fromIdbString = typeof fromIdb === 'string' ? fromIdb : null;
    if (!fromIdbString) {
      console.warn(`[storage] Missing IndexedDB payload for ${key}.`);
    }
    return fromIdbString;
  }

  async function persistImage(value: string | null, key: string): Promise<string | null> {
    if (!value) {
      await idbDelete(key);
      return null;
    }

    const stored = await idbSet(key, value);
    if (stored) return IDB_MARKER;

    console.warn(`[storage] IndexedDB write failed for ${key}; fallback to localStorage payload.`);
    return value;
  }

  async function createWorkspaceThumbnail(src: string | null): Promise<string | null> {
    if (!src) return null;
    return new Promise((resolve) => {
      const img = new Image();
      img.onload = () => {
        const maxSide = 96;
        const ratio = Math.min(maxSide / img.width, maxSide / img.height);
        const w = Math.max(1, Math.round(img.width * ratio));
        const h = Math.max(1, Math.round(img.height * ratio));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) return resolve(null);
        ctx.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL('image/webp', 0.7));
      };
      img.onerror = () => resolve(null);
      img.src = src;
    });
  }

  function restoreCorrectedImageFromSrc(src: string) {
    const correctedImg = new Image();
    correctedImg.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = correctedImg.width;
      canvas.height = correctedImg.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.drawImage(correctedImg, 0, 0);
      correctedImageData.value = ctx.getImageData(0, 0, correctedImg.width, correctedImg.height);
      correctedCanvas.value = canvas;
    };
    correctedImg.onerror = () => {
      correctedImageSrc.value = null;
      correctedImageData.value = null;
      correctedCanvas.value = null;
      showCorrected.value = false;
    };
    correctedImg.src = src;
  }

  function transitionTo(newMode: Mode) {
    const oldMode = mode.value;
    if (oldMode === newMode) return;

    mode.value = newMode;

    if (import.meta.env.DEV) {
    }
  }

  function clearCalibrationState() {
    pixelPerMm.value = null;
    perspectiveMatrix.value = null;
    fullPerspectiveMatrix.value = null;
    fullPerspectiveMatrixInv.value = null;
    lensK1.value = 0;
    flattenedCorners.value = [];
    correctedImageData.value = null;
    correctedImageSrc.value = null;
    correctedCanvas.value = null;
    showCorrected.value = false;
    pendingCorrectedRestore.value = false;
  }

  function clearMeasurementsState() {
    measurements.value = [];
    activeMeasurement.value = null;
    hoveredMeasurementId.value = null;
    selectedMeasurementId.value = null;
  }

  function clearSessionState(options: { keepCorners?: boolean } = {}) {
    clearCalibrationState();
    clearMeasurementsState();
    if (!options.keepCorners) {
      corners.value = [];
    }
  }

  function loadFromStorage() {
    hydrationComplete.value = false;
    workspaceReady.value = false;
    void (async () => {
      await refreshWorkspaceList();

      const resolvedId = resolveWorkspaceId();
      if (!resolvedId) {
        const freshId = generateWorkspaceId();
        workspaceId.value = freshId;
        workspaceName.value = defaultWorkspaceName(freshId);
        setWorkspaceInUrl(freshId, false);
      } else {
        workspaceId.value = resolvedId;
      }
      workspaceChooserOpen.value = false;
      startWorkspaceLock();

      try {
        let parsed: StoredState | null = null;
        let usingLegacyStorage = false;
        const allowLegacyMigration = workspaceList.value.length === 0;

        const meta = await idbGet(workspaceId.value, IDB_STORE_META) as WorkspaceMeta | null;
        workspaceName.value = meta?.name || defaultWorkspaceName(workspaceId.value);

        const record = await idbGet(workspaceId.value, IDB_STORE_STATES) as WorkspaceStateRecord | null;
        if (record?.state) {
          parsed = record.state;
        } else if (allowLegacyMigration) {
          const legacy = localStorage.getItem(STORAGE_KEY);
          if (legacy) {
            parsed = JSON.parse(legacy) as StoredState;
            usingLegacyStorage = true;
          }
        }

        if (!parsed) {
          transitionTo('idle');
          workspaceReady.value = true;
          hydrationComplete.value = true;
          await refreshWorkspaceList();
          return;
        }

        paperSize.value = parsed.paperSize || 'A4';
        measurements.value = parsed.measurements || [];
        corners.value = parsed.corners || [];
        flattenedCorners.value = parsed.flattenedCorners || [];
        pixelPerMm.value = parsed.pixelPerMm ?? null;
        perspectiveMatrix.value = parsed.perspectiveMatrix || null;
        fullPerspectiveMatrix.value = parsed.fullPerspectiveMatrix || null;
        fullPerspectiveMatrixInv.value = parsed.fullPerspectiveMatrixInv || null;
        lensK1.value = Number.isFinite(parsed.lensK1) ? parsed.lensK1 : 0;
        lensCorrectionEnabled.value = parsed.lensCorrectionEnabled === true;

        const originalKey = usingLegacyStorage ? ORIGINAL_IMAGE_KEY : scopedAssetKey(ORIGINAL_IMAGE_KEY);
        const correctedKey = usingLegacyStorage ? CORRECTED_IMAGE_KEY : scopedAssetKey(CORRECTED_IMAGE_KEY);

        const restoredImageSrc = await resolvePersistedImage(parsed.imageSrc, originalKey);
        const restoredCorrectedSrc = await resolvePersistedImage(parsed.correctedImageSrc, correctedKey);

        imageSrc.value = restoredImageSrc;
        correctedImageSrc.value = restoredCorrectedSrc;
        showCorrected.value = !!parsed.showCorrected && !!restoredCorrectedSrc;
        pendingCorrectedRestore.value = !!parsed.showCorrected && !restoredCorrectedSrc;

        if (restoredCorrectedSrc) {
          restoreCorrectedImageFromSrc(restoredCorrectedSrc);
        }

        if (restoredImageSrc) {
          const img = new Image();
          img.onload = () => {
            imageEl.value = img;
            if (corners.value.length === 4 && pixelPerMm.value !== null && fullPerspectiveMatrix.value && fullPerspectiveMatrixInv.value) {
              transitionTo('measuring');
            } else if (corners.value.length === 4) {
              transitionTo('corners-confirmed');
            } else {
              transitionTo('image-loaded');
            }
            workspaceReady.value = true;
            hydrationComplete.value = true;
          };
          img.onerror = () => {
            imageSrc.value = null;
            imageEl.value = null;
            transitionTo('idle');
            workspaceReady.value = true;
            hydrationComplete.value = true;
          };
          img.src = restoredImageSrc;
        } else {
          transitionTo('idle');
          workspaceReady.value = true;
          hydrationComplete.value = true;
        }

      } catch {
        console.warn('Failed to load workspace state');
        workspaceReady.value = true;
        hydrationComplete.value = true;
      }
    })();
  }

  let saveTimeout: number | null = null;

  function saveToStorage() {
    if (!workspaceId.value) return;
    if (!canWrite()) return;
    if (saveTimeout !== null) {
      window.clearTimeout(saveTimeout);
    }
    saveTimeout = window.setTimeout(() => {
      void (async () => {
        const isEmptyWorkspace = !imageSrc.value
          && corners.value.length === 0
          && measurements.value.length === 0
          && activeMeasurement.value === null
          && pixelPerMm.value === null
          && !perspectiveMatrix.value
          && !fullPerspectiveMatrix.value
          && !fullPerspectiveMatrixInv.value
          && !correctedImageSrc.value;

        if (isEmptyWorkspace) {
          await idbDelete(workspaceId.value, IDB_STORE_STATES);
          await idbDelete(workspaceId.value, IDB_STORE_META);
          await idbDelete(scopedAssetKey(ORIGINAL_IMAGE_KEY));
          await idbDelete(scopedAssetKey(CORRECTED_IMAGE_KEY));
          await refreshWorkspaceList();
          return;
        }

        const persistedImageScoped = await persistImage(imageSrc.value, scopedAssetKey(ORIGINAL_IMAGE_KEY));
        const persistedCorrected = await persistImage(correctedImageSrc.value, scopedAssetKey(CORRECTED_IMAGE_KEY));

        const state: StoredState = {
          paperSize: paperSize.value,
          measurements: measurements.value,
          imageSrc: persistedImageScoped,
          corners: corners.value,
          flattenedCorners: flattenedCorners.value,
          pixelPerMm: pixelPerMm.value,
          perspectiveMatrix: perspectiveMatrix.value,
          fullPerspectiveMatrix: fullPerspectiveMatrix.value,
          fullPerspectiveMatrixInv: fullPerspectiveMatrixInv.value,
          lensK1: lensK1.value,
          lensCorrectionEnabled: lensCorrectionEnabled.value,
          correctedImageSrc: persistedCorrected,
          showCorrected: showCorrected.value,
        };

        const statePlain = JSON.parse(JSON.stringify(state)) as StoredState;

        const now = Date.now();
        await idbSet(workspaceId.value, { id: workspaceId.value, state: statePlain } satisfies WorkspaceStateRecord, IDB_STORE_STATES);
        const thumbnail = await createWorkspaceThumbnail(imageSrc.value);
        await idbSet(workspaceId.value, {
          id: workspaceId.value,
          name: workspaceName.value.trim() || defaultWorkspaceName(workspaceId.value),
          updatedAt: now,
          thumbnail,
          measurementCount: measurements.value.length,
        } satisfies WorkspaceMeta, IDB_STORE_META);
        await pruneWorkspaces();
        await refreshWorkspaceList();
      })();
    }, 500);
  }

  function setImage(src: string | null) {
    if (!canWrite()) return;
    clearSessionState();
    pendingCorrectedRestore.value = false;
    imageSrc.value = src;
    if (src) {
      const img = new Image();
      img.onload = () => {
        imageEl.value = img;
        transitionTo('image-loaded');
        saveToStorage();
      };
      img.src = src;
    } else {
      imageEl.value = null;
      transitionTo('idle');
      saveToStorage();
    }
  }

  function setImageFromFile(file: File) {
    return new Promise<void>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = async (event) => {
        const src = event.target?.result as string;
        const nextWorkspaceName = workspaceNameFromFilename(file.name);
        if (nextWorkspaceName) {
          await renameCurrentWorkspace(nextWorkspaceName);
        }
        setImage(src);
        resolve();
      };
      reader.onerror = () => reject(new Error('Failed to read image file'));
      reader.readAsDataURL(file);
    });
  }


  function setCorners(cornerPoints: Point[]) {
    if (!canWrite()) return;
    corners.value = [...cornerPoints];

    // If we are already measuring, we don't want to reset the state machine.
    // Keep perspective matrix, but refresh scale estimate from adjusted corners.
    if (mode.value === 'measuring') {
      recalibrateScale();
      saveToStorage();
      return;
    }

    clearCalibrationState();
    clearMeasurementsState();
    if (cornerPoints.length === 4) {
      transitionTo('corners-confirmed');
    } else if (imageSrc.value) {
      transitionTo('image-loaded');
    } else {
      transitionTo('idle');
    }
    saveToStorage();
  }

  function setMode(newMode: Mode) {
    transitionTo(newMode);
  }

  function setPaperSize(size: PaperSize) {
    if (!canWrite()) return;
    const changed = paperSize.value !== size;
    paperSize.value = size;
    if (changed && imageSrc.value) {
      clearSessionState({ keepCorners: true });
      transitionTo(corners.value.length === 4 ? 'corners-confirmed' : 'image-loaded');
    }
    saveToStorage();
  }

  function setPixelPerMm(ratio: number) {
    if (!canWrite()) return;
    pixelPerMm.value = ratio;
    if (ratio !== null) {
      transitionTo('measuring');
      updateDistances();
    }
    saveToStorage();
  }

  function recalibrateScale() {
    if (!canWrite()) return;
    if (corners.value.length !== 4 || !fullPerspectiveMatrix.value) return;

    // 1. Project the LIVE corners into the current FLATTENED coordinate system
    const p = corners.value.map(c => transformPointLocal(c, fullPerspectiveMatrix.value!));

    // 2. Calculate the pixel width/height of the paper bounds in this flattened space
    const pW = (Math.hypot(p[1].x - p[0].x, p[1].y - p[0].y) + Math.hypot(p[2].x - p[3].x, p[2].y - p[3].y)) / 2;
    const pH = (Math.hypot(p[3].x - p[0].x, p[3].y - p[0].y) + Math.hypot(p[2].x - p[1].x, p[2].y - p[1].y)) / 2;

    const dims = paperDimensions[paperSize.value];
    const isLandscape = pW > pH;
    const realW = isLandscape ? Math.max(dims.width, dims.height) : Math.min(dims.width, dims.height);
    const realH = isLandscape ? Math.min(dims.width, dims.height) : Math.max(dims.width, dims.height);

    // 3. The Scale (px/mm) is the average ratio of pixels to real millimeters
    pixelPerMm.value = (pW / realW + pH / realH) / 2;

    updateDistances();
    saveToStorage();
  }

  function setPerspectiveMatrix(matrix: number[] | null) {
    if (!canWrite()) return;
    perspectiveMatrix.value = matrix;
  }

  function setFullPerspectiveMatrices(matrix: number[] | null, invMatrix: number[] | null) {
    if (!canWrite()) return;
    fullPerspectiveMatrix.value = matrix;
    fullPerspectiveMatrixInv.value = invMatrix;
  }

  function setLensK1(value: number) {
    if (!canWrite()) return;
    lensK1.value = Number.isFinite(value) ? value : 0;
    saveToStorage();
  }

  function setLensCorrectionEnabled(enabled: boolean) {
    if (!canWrite()) return;
    lensCorrectionEnabled.value = enabled;
    saveToStorage();
  }

  const correctedCanvas = ref<HTMLCanvasElement | null>(null);

  function calculateDistance(p1: Point, p2: Point) {
    if (!pixelPerMm.value) return 0;
    return Math.hypot(p2.x - p1.x, p2.y - p1.y) / pixelPerMm.value;
  }

  function setCorrectedImageData(data: ImageData | null) {
    if (!canWrite()) return;
    correctedImageData.value = data;
    if (data) {
      const canvas = document.createElement('canvas');
      canvas.width = data.width;
      canvas.height = data.height;
      const ctx = canvas.getContext('2d');
      ctx?.putImageData(data, 0, 0);
      correctedCanvas.value = canvas;
      correctedImageSrc.value = canvas.toDataURL('image/webp', 0.8);
      pendingCorrectedRestore.value = false;
      saveToStorage();
    } else {
      correctedCanvas.value = null;
      correctedImageSrc.value = null;
      pendingCorrectedRestore.value = false;
      saveToStorage();
    }
  }

  function consumePendingCorrectedRestore() {
    const pending = pendingCorrectedRestore.value;
    pendingCorrectedRestore.value = false;
    return pending;
  }

  function transformPointLocal(pt: Point, matrix: number[]): Point {
    const [m00, m01, m02, m10, m11, m12, m20, m21, m22] = matrix;
    const x = pt.x, y = pt.y;
    const w = m20 * x + m21 * y + m22;
    return {
      x: (m00 * x + m01 * y + m02) / w,
      y: (m10 * x + m11 * y + m12) / w,
    };
  }

  function updateDistances() {
    if (!pixelPerMm.value) return;

    measurements.value.forEach(m => {
      m.distanceMm = Math.hypot(m.end.x - m.start.x, m.end.y - m.start.y) / pixelPerMm.value!;
    });

    if (activeMeasurement.value) {
      const m = activeMeasurement.value;
      m.distanceMm = Math.hypot(m.end.x - m.start.x, m.end.y - m.start.y) / pixelPerMm.value!;
    }
    saveToStorage();
  }

  function addMeasurementPoint(point: Point) {
    if (!canWrite()) return;
    if (!activeMeasurement.value) {
      const color = COLOR_PALETTE[measurements.value.length % COLOR_PALETTE.length];
      const newMeasurement: Measurement = {
        id: crypto.randomUUID(),
        label: `Measurement ${measurements.value.length + 1}`,
        start: point,
        end: point,
        distanceMm: 0,
        color: color,
      };
      activeMeasurement.value = newMeasurement;
    } else {
      if (!activeMeasurement.value) return;
      activeMeasurement.value.end = point;

      updateDistances();

      if (activeMeasurement.value.start.x !== activeMeasurement.value.end.x ||
        activeMeasurement.value.start.y !== activeMeasurement.value.end.y) {
        measurements.value.push({ ...activeMeasurement.value });
      }
      activeMeasurement.value = null;
      transitionTo('measuring');
      saveToStorage();
    }
  }

  function updateActiveMeasurement(point: Point) {
    if (!activeMeasurement.value || !pixelPerMm.value) return;
    activeMeasurement.value.end = point;
    const p1 = activeMeasurement.value.start;
    const p2 = activeMeasurement.value.end;
    activeMeasurement.value.distanceMm = Math.hypot(p2.x - p1.x, p2.y - p1.y) / pixelPerMm.value;
  }

  function updateMeasurementPoint(id: string, type: 'start' | 'end', pt: Point) {
    if (!canWrite()) return;
    console.log('Updating measurement point:', id, type, pt);
    const m = measurements.value.find(item => item.id === id);
    if (m) {
      m[type] = pt;
      m.distanceMm = calculateDistance(m.start, m.end);
      saveToStorage();
    }
  }

  function updateMeasurementLabel(id: string, label: string) {
    if (!canWrite()) return;
    const measurement = measurements.value.find(m => m.id === id);
    if (measurement) {
      measurement.label = label;
      saveToStorage();
    }
  }

  function remapMeasurements(oldInvMatrix: number[], newMatrix: number[]) {
    if (!canWrite()) return;
    const remapPoint = (pt: Point): Point => {
      const original = transformPointLocal(pt, oldInvMatrix);
      return transformPointLocal(original, newMatrix);
    };

    measurements.value = measurements.value.map((m) => ({
      ...m,
      start: remapPoint(m.start),
      end: remapPoint(m.end),
    }));

    if (activeMeasurement.value) {
      activeMeasurement.value = {
        ...activeMeasurement.value,
        start: remapPoint(activeMeasurement.value.start),
        end: remapPoint(activeMeasurement.value.end),
      };
    }
  }

  function deleteMeasurement(id: string) {
    if (!canWrite()) return;
    const index = measurements.value.findIndex(m => m.id === id);
    if (index !== -1) {
      measurements.value.splice(index, 1);
      if (hoveredMeasurementId.value === id) hoveredMeasurementId.value = null;
      if (selectedMeasurementId.value === id) selectedMeasurementId.value = null;
      saveToStorage();
    }
  }

  function clearActiveMeasurement() {
    activeMeasurement.value = null;
  }

  function clearAll(skipConfirm = false) {
    if (!canWrite()) return;
    if (!skipConfirm && typeof window !== 'undefined') {
      const ok = window.confirm('Clear this workspace data? This removes image, calibration, and measurements.');
      if (!ok) return;
    }
    imageSrc.value = null;
    clearSessionState();
    transitionTo('idle');
    saveToStorage();
  }

  function exportMeasurementsCsv(): string {
    const escapeCsv = (value: string | number) => {
      const str = String(value);
      if (/[",\n]/.test(str)) {
        return `"${str.replace(/"/g, '""')}"`;
      }
      return str;
    };

    const lines = ['Label,Start X,Start Y,End X,End Y,Distance (mm)'];
    for (const m of measurements.value) {
      lines.push([
        escapeCsv(m.label),
        escapeCsv(m.start.x.toFixed(2)),
        escapeCsv(m.start.y.toFixed(2)),
        escapeCsv(m.end.x.toFixed(2)),
        escapeCsv(m.end.y.toFixed(2)),
        escapeCsv(m.distanceMm.toFixed(2)),
      ].join(','));
    }
    return lines.join('\n');
  }

  loadFromStorage();

  if (typeof window !== 'undefined') {
    window.addEventListener('beforeunload', () => {
      stopWorkspaceLock();
    });
  }

  watch(showCorrected, () => {
    if (showCorrected.value && !correctedImageData.value && correctedImageSrc.value) {
      restoreCorrectedImageFromSrc(correctedImageSrc.value);
    }
    saveToStorage();
  });

  return {
    workspaceId,
    workspaceName,
    workspaceList,
    workspaceChooserOpen,
    workspaceReady,
    isReadOnly,
    lockStatus,
    imageEl,
    imageSrc,
    corners,
    flattenedCorners,
    paperSize,
    pixelPerMm,
    mode,
    measurements,
    activeMeasurement,
    calibrated,
    canMeasure,
    hasCorrectedImage,
    perspectiveMatrix,
    fullPerspectiveMatrix,
    fullPerspectiveMatrixInv,
    lensK1,
    lensCorrectionEnabled,
    correctedImageData,
    correctedCanvas,
    showCorrected,
    pendingCorrectedRestore,
    hydrationComplete,
    hoveredMeasurementId,
    selectedMeasurementId,
    transitionTo,
    setImage,
    setImageFromFile,
    setCorners,
    setMode,
    setPaperSize,
    setPixelPerMm,
    recalibrateScale,
    setPerspectiveMatrix,
    setFullPerspectiveMatrices,
    setLensK1,
    setLensCorrectionEnabled,
    setCorrectedImageData,
    consumePendingCorrectedRestore,
    addMeasurementPoint,
    updateActiveMeasurement,
    updateMeasurementPoint,
    updateDistances,
    updateMeasurementLabel,
    remapMeasurements,
    deleteMeasurement,
    clearActiveMeasurement,
    clearAll,
    exportMeasurementsCsv,
    saveToStorage,
    refreshWorkspaceList,
    createWorkspace,
    openWorkspace,
    deleteWorkspace,
    duplicateWorkspace,
    exportWorkspaceAsJson,
    importWorkspaceFromJson,
    setWorkspaceChooserOpen,
    renameCurrentWorkspace,
  };
});
