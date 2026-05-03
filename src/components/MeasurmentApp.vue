<script setup lang="ts">
import { ref, computed, watch, nextTick } from 'vue';
import { useMeasureStore, type Measurement, type PaperSize, type Point } from '../stores/measureStore';
import { useOpenCV } from '../composables/useOpenCV';
import CanvasViewer from './ui/CanvasViewer.vue';
import TopBar from './ui/TopBar.vue';
import RightBar from './ui/RightBar.vue';
import DraggableHandle from './ui/DraggableHandle.vue';
import Magnifier from './ui/Magnifier.vue';
import Button from './ui/Button.vue';

const store = useMeasureStore();
const { transformPoint, loadOpenCV, applyPerspectiveCorrectionFull } = useOpenCV();
const canvasViewerRef = ref<any>(null);
const emptyStateFileInput = ref<HTMLInputElement | null>(null);
const workspaceImportInput = ref<HTMLInputElement | null>(null);
const demoLoading = ref(false);

// Drag state for Magnifier
const activeDrag = ref<{
  imageX: number;
  imageY: number;
  screenX: number;
  screenY: number;
} | null>(null);

const displayCorners = computed(() => {
  if (!store.showCorrected || !store.fullPerspectiveMatrix) return store.corners;
  return store.corners.map(c => transformPoint(c, store.fullPerspectiveMatrix!));
});

function updateCorner(index: number, pos: { x: number, y: number }, e: PointerEvent) {
  let finalPos = pos;
  if (store.showCorrected && store.fullPerspectiveMatrixInv) {
    finalPos = transformPoint(pos, store.fullPerspectiveMatrixInv);
  }

  const newCorners = [...store.corners];
  newCorners[index] = finalPos;
  store.setCorners(newCorners);

  if (activeDrag.value) {
    activeDrag.value.imageX = pos.x;
    activeDrag.value.imageY = pos.y;
    activeDrag.value.screenX = e.clientX;
    activeDrag.value.screenY = e.clientY;
  }
}

function updateMeasurement(id: string, type: 'start' | 'end', pos: { x: number, y: number }, e: PointerEvent) {
  let finalPos = pos;
  if (!store.showCorrected && store.fullPerspectiveMatrix) {
    finalPos = transformPoint(pos, store.fullPerspectiveMatrix);
  }
  store.updateMeasurementPoint(id, type, finalPos);

  if (activeDrag.value) {
    activeDrag.value.imageX = pos.x;
    activeDrag.value.imageY = pos.y;
    activeDrag.value.screenX = e.clientX;
    activeDrag.value.screenY = e.clientY;
  }
}

function onDragStart(pos: { x: number, y: number }, e: PointerEvent) {
  activeDrag.value = {
    imageX: pos.x,
    imageY: pos.y,
    screenX: e.clientX,
    screenY: e.clientY
  };
}

function onDragEnd() {
  activeDrag.value = null;
}

function openEmptyStateUpload() {
  emptyStateFileInput.value?.click();
}

function onEmptyStateFileChange(e: Event) {
  const file = (e.target as HTMLInputElement).files?.[0];
  if (!file) return;
  store.setImageFromFile(file);
  (e.target as HTMLInputElement).value = '';
}

function openWorkspaceImport() {
  workspaceImportInput.value?.click();
}

async function onWorkspaceImportChange(e: Event) {
  const file = (e.target as HTMLInputElement).files?.[0];
  if (!file) return;
  try {
    const json = await file.text();
    const id = await store.importWorkspaceFromJson(json);
    if (id) {
      store.openWorkspace(id);
    }
  } finally {
    (e.target as HTMLInputElement).value = '';
  }
}

async function exportWorkspace(id: string) {
  const json = await store.exportWorkspaceAsJson(id);
  if (!json) return;
  const ws = store.workspaceList.find((item) => item.id === id);
  const safeName = (ws?.name || `workspace-${id.slice(0, 8)}`).replace(/[^a-z0-9-_]+/gi, '-').replace(/^-+|-+$/g, '').toLowerCase() || 'workspace';
  const blob = new Blob([json], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${safeName}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

type DemoWorkspacePayload = {
  workspaceId?: string;
  meta?: {
    name?: string;
  } | null;
  stateRecord?: {
    state?: {
      paperSize?: PaperSize;
      measurements?: Measurement[];
      imageSrc?: string | null;
      corners?: Point[];
      flattenedCorners?: Point[];
      pixelPerMm?: number | null;
      perspectiveMatrix?: number[] | null;
      fullPerspectiveMatrix?: number[] | null;
      fullPerspectiveMatrixInv?: number[] | null;
      lensK1?: number;
      lensCorrectionEnabled?: boolean;
      correctedImageSrc?: string | null;
      showCorrected?: boolean;
    } | null;
  } | null;
  originalImage?: string | null;
  correctedImage?: string | null;
};

const DEMO_IDB_MARKER = '__idb__';

async function fetchDemoWorkspacePayload(): Promise<DemoWorkspacePayload> {
  const candidates = ['/raw/demo.json', '/demo.json'];
  for (const path of candidates) {
    try {
      const res = await fetch(path, { cache: 'no-store' });
      if (!res.ok) continue;
      const payload = await res.json() as DemoWorkspacePayload;
      if (payload?.stateRecord?.state) return payload;
    } catch {
      // Continue to the next candidate path.
    }
  }
  throw new Error('Demo workspace JSON is missing or invalid.');
}

async function imageDataFromSrc(src: string): Promise<ImageData> {
  const img = new Image();
  img.src = src;
  await new Promise<void>((resolve, reject) => {
    img.onload = () => resolve();
    img.onerror = () => reject(new Error('Failed to load image source from demo payload.'));
  });
  const canvas = document.createElement('canvas');
  canvas.width = img.width;
  canvas.height = img.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Failed to create canvas context for demo image.');
  ctx.drawImage(img, 0, 0);
  return ctx.getImageData(0, 0, canvas.width, canvas.height);
}

async function loadDemoImage() {
  if (demoLoading.value) return;
  demoLoading.value = true;
  try {
    const payload = await fetchDemoWorkspacePayload();
    const state = payload.stateRecord?.state;
    if (!state) throw new Error('Demo workspace state is missing.');

    const originalSrc = state.imageSrc === DEMO_IDB_MARKER ? payload.originalImage : state.imageSrc;
    const correctedSrc = state.correctedImageSrc === DEMO_IDB_MARKER ? payload.correctedImage : state.correctedImageSrc;

    if (!originalSrc) throw new Error('Demo workspace original image is missing.');

    store.setImage(originalSrc);
    store.setPaperSize(state.paperSize || 'A4');
    store.setCorners(Array.isArray(state.corners) ? state.corners : []);
    store.flattenedCorners = Array.isArray(state.flattenedCorners) ? state.flattenedCorners : [];
    store.setLensK1(Number.isFinite(state.lensK1) ? state.lensK1! : 0);
    store.setLensCorrectionEnabled(state.lensCorrectionEnabled === true);
    store.setPerspectiveMatrix(Array.isArray(state.perspectiveMatrix) ? state.perspectiveMatrix : null);
    store.setFullPerspectiveMatrices(
      Array.isArray(state.fullPerspectiveMatrix) ? state.fullPerspectiveMatrix : null,
      Array.isArray(state.fullPerspectiveMatrixInv) ? state.fullPerspectiveMatrixInv : null
    );

    if (typeof state.pixelPerMm === 'number' && Number.isFinite(state.pixelPerMm)) {
      store.setPixelPerMm(state.pixelPerMm);
    }

    if (correctedSrc) {
      const correctedImageData = await imageDataFromSrc(correctedSrc);
      store.setCorrectedImageData(correctedImageData);
    } else {
      store.setCorrectedImageData(null);
    }

    store.showCorrected = !!state.showCorrected && !!correctedSrc;
    store.measurements = Array.isArray(state.measurements) ? state.measurements : [];
    await store.renameCurrentWorkspace('demo');
    store.clearActiveMeasurement();
    store.selectedMeasurementId = null;
    store.updateDistances();
    store.transitionTo('measuring');
  } catch (err) {
    console.error('Failed to restore demo workspace preset:', err);
  } finally {
    demoLoading.value = false;
  }
}

async function createAndOpenWorkspace() {
  const id = await store.createWorkspace();
  store.openWorkspace(id);
}

function openWorkspace(id: string) {
  store.openWorkspace(id);
}

async function deleteWorkspace(id: string) {
  if (store.workspaceId === id) return;
  await store.deleteWorkspace(id);
}

const displayMeasurements = computed(() => {
  if (store.showCorrected || !store.fullPerspectiveMatrixInv) return store.measurements;
  return store.measurements.map(m => ({
    ...m,
    start: transformPoint(m.start, store.fullPerspectiveMatrixInv!),
    end: transformPoint(m.end, store.fullPerspectiveMatrixInv!)
  }));
});

const displayActiveMeasurement = computed(() => {
  if (!store.activeMeasurement) return null;
  if (store.showCorrected || !store.fullPerspectiveMatrixInv) return store.activeMeasurement;
  return {
    ...store.activeMeasurement,
    start: transformPoint(store.activeMeasurement.start, store.fullPerspectiveMatrixInv!),
    end: transformPoint(store.activeMeasurement.end, store.fullPerspectiveMatrixInv!)
  };
});

const polygonPoints = computed(() => {
  return displayCorners.value.map(c => `${c.x},${c.y}`).join(' ');
});

const hasRestorableCalibration = computed(() => {
  return !!store.imageSrc
    && store.corners.length === 4
    && !!store.fullPerspectiveMatrix
    && !!store.fullPerspectiveMatrixInv
    && store.pixelPerMm !== null;
});

let restoringFlattened = false;
let postHydrationReadyAt = 0;

async function restoreFlattenedAfterHydration() {
  if (restoringFlattened) return;
  if (!store.hydrationComplete) return;
  if (Date.now() < postHydrationReadyAt) return;
  if (!hasRestorableCalibration.value) return;
  if (store.correctedImageData) return;
  if (!store.imageEl) return;
  if (!store.consumePendingCorrectedRestore()) return;

  store.showCorrected = false;

  restoringFlattened = true;
  try {
    await nextTick();

    await loadOpenCV();

    const dims = store.paperSize === 'letter'
      ? { width: 215.9, height: 279.4 }
      : { width: 210, height: 297 };

    const { imageData } = applyPerspectiveCorrectionFull(
      store.imageEl,
      store.corners,
      0.08,
      dims.width,
      dims.height,
      store.lensCorrectionEnabled ? (store.lensK1 || 0) : 0
    );

    store.setCorrectedImageData(imageData);
    store.showCorrected = true;
    console.log('[session] Restored flattened image from saved calibration.');
  } catch (err) {
    console.warn('[session] Failed to restore flattened image from calibration.', err);
  } finally {
    restoringFlattened = false;
  }
}

watch(
  () => store.hydrationComplete,
  () => {
    if (store.hydrationComplete) {
      postHydrationReadyAt = Date.now() + 1200;
    }
  },
  { immediate: true }
);

watch(
  () => [store.hydrationComplete, store.imageEl, store.correctedImageData, store.fullPerspectiveMatrix, store.pendingCorrectedRestore],
  () => {
    void restoreFlattenedAfterHydration();
  },
  { immediate: true }
);

function handleGlobalKeydown(e: KeyboardEvent) {
  if (e.key === 'Escape') {
    if (store.workspaceChooserOpen) {
      store.setWorkspaceChooserOpen(false);
      return;
    }
    store.clearActiveMeasurement();
    store.selectedMeasurementId = null;
  }
}

import { onMounted, onUnmounted } from 'vue';
onMounted(() => window.addEventListener('keydown', handleGlobalKeydown));
onUnmounted(() => window.removeEventListener('keydown', handleGlobalKeydown));
</script>

<template>
  <div class="h-screen flex flex-col overflow-hidden relative" style="background:#F5F4F2; font-family:'Barlow',sans-serif">
    <input
      ref="workspaceImportInput"
      type="file"
      class="hidden"
      accept="application/json,.json"
      @change="onWorkspaceImportChange"
    />

    <div
      v-if="store.workspaceChooserOpen"
      class="fixed inset-0 z-[260] flex items-center justify-center"
      style="background: rgba(10, 11, 13, 0.72);"
    >
      <div class="w-[460px] max-w-[92vw] border border-white/20 bg-black/55 p-5">
        <div class="flex items-center justify-between gap-2">
          <div>
            <p class="text-[11px] font-semibold tracking-[0.16em] uppercase text-white/80">Choose Workspace</p>
            <p class="text-[9px] font-medium tracking-[0.08em] uppercase text-white/45 mt-1">Max 10 saved workspaces</p>
          </div>
          <button class="w-7 h-7 border border-white/20 text-white/60 hover:text-white cursor-pointer" @click="store.setWorkspaceChooserOpen(false)">×</button>
        </div>

        <div class="mt-4 space-y-2 max-h-[320px] overflow-y-auto">
          <div
            v-for="ws in store.workspaceList"
            :key="ws.id"
            class="w-full border border-white/20 bg-black/35 px-3 py-2 hover:border-white/40 transition-colors"
          >
            <div class="flex items-center justify-between gap-2">
              <button class="flex-1 text-left cursor-pointer" @click="openWorkspace(ws.id)">
                <p class="text-[10px] font-semibold tracking-[0.12em] uppercase text-white/80">{{ ws.name }}</p>
                <p class="text-[9px] font-mono text-white/45 mt-1">{{ ws.id }}</p>
              </button>
              <button
                class="h-7 px-2 border border-white/20 text-[9px] font-semibold tracking-[0.08em] uppercase text-white/70 hover:text-white hover:border-white/40 transition-colors cursor-pointer"
                title="Export workspace"
                @click="exportWorkspace(ws.id)"
              >
                Export
              </button>
              <button
                class="w-7 h-7 border border-white/20 text-white/50 hover:text-[#C8201C] hover:border-[#C8201C]/50 transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                :disabled="store.workspaceId === ws.id"
                title="Delete workspace"
                @click="deleteWorkspace(ws.id)"
              >
                ×
              </button>
            </div>
          </div>
          <p v-if="store.workspaceList.length === 0" class="text-[10px] text-white/45">No saved workspace.</p>
        </div>

        <div class="mt-4">
          <Button variant="outline" size="sm" class="w-full mb-2" @click="openWorkspaceImport">
            Load Workspace
          </Button>
          <Button variant="primary" size="sm" class="w-full" @click="createAndOpenWorkspace">
            New Workspace
          </Button>
        </div>
      </div>
    </div>

    <div
      v-if="!store.hydrationComplete || demoLoading"
      class="fixed inset-0 z-[200] flex items-center justify-center"
      style="background: rgba(12, 13, 15, 0.58);"
    >
      <div class="px-7 py-5 border border-white/20 bg-black/45 text-center min-w-[280px]">
        <div class="mx-auto w-5 h-5 border-2 border-white/25 border-t-white/80 animate-spin mb-3"></div>
        <p class="text-[11px] font-semibold tracking-[0.16em] uppercase text-white/85">
          {{ demoLoading ? 'Loading Demo Workspace' : 'Restoring Session' }}
        </p>
        <p class="text-[9px] font-medium tracking-[0.08em] uppercase text-white/45 mt-1">
          {{ demoLoading ? 'Applying saved image and calibration' : 'Loading image and calibration' }}
        </p>
      </div>
    </div>

    <TopBar />

    <div v-if="store.isReadOnly" class="h-8 bg-[#A56800] text-white text-[10px] tracking-[0.1em] uppercase font-semibold flex items-center px-4">
      Readonly Workspace · Another tab owns lock for this workspace
    </div>
    
    <div class="flex-1 flex overflow-hidden">
      <!-- Main Canvas Area -->
      <CanvasViewer ref="canvasViewerRef" :show-corrected="store.showCorrected">
        <template #empty>
          <div class="w-[340px] border border-white/20 bg-black/35 backdrop-blur-[2px] p-5 text-center">
            <p class="text-[11px] font-semibold tracking-[0.15em] uppercase text-white/75">Start Measurement</p>
            <p class="text-[10px] leading-relaxed text-white/50 mt-2">
              Upload photo of paper on desk, or use demo image.
            </p>
            <div class="mt-4 space-y-2 pointer-events-auto">
              <input
                ref="emptyStateFileInput"
                type="file"
                class="hidden"
                accept="image/*"
                @change="onEmptyStateFileChange"
              />
              <Button variant="primary" size="sm" class="w-full" @click="openEmptyStateUpload">
                Upload Photo
              </Button>
              <Button variant="outline" size="sm" class="w-full" :disabled="demoLoading" @click="loadDemoImage">
                Try Demo Image
              </Button>
              <Button variant="outline" size="sm" class="w-full" @click="openWorkspaceImport">
                Load Workspace
              </Button>
            </div>
          </div>
        </template>

        <!-- 1. SVG Slot -->
        <template #svg="{ zoom }">
          <template v-if="store.hydrationComplete">
          <!-- Paper outline: precise dashed white rectangle -->
          <polygon
            v-if="store.corners.length === 4"
            :points="polygonPoints"
            fill="rgba(255, 255, 255, 0.03)"
            stroke="rgba(255, 255, 255, 0.45)"
            stroke-width="1"
            stroke-linejoin="miter"
            :stroke-dasharray="`${8/zoom},${5/zoom}`"
            vector-effect="non-scaling-stroke"
          />

          <!-- Confirmed measurements -->
          <g 
            v-for="(m, i) in displayMeasurements" 
            :key="'m'+i"
            :opacity="(store.hoveredMeasurementId && store.hoveredMeasurementId !== m.id) || (store.selectedMeasurementId && store.selectedMeasurementId !== m.id) ? 0.65 : 1"
            class="transition-opacity duration-200"
          >

            <!-- Selected/hover glow -->
            <line
              v-if="store.hoveredMeasurementId === m.id || store.selectedMeasurementId === m.id"
              :x1="m.start.x" :y1="m.start.y"
              :x2="m.end.x" :y2="m.end.y"
              stroke="rgba(255,255,255,0.8)"
              stroke-width="6"
              stroke-linecap="butt"
              vector-effect="non-scaling-stroke"
            />

            <!-- Shadow/halo for legibility -->
            <line
              :x1="m.start.x" :y1="m.start.y"
              :x2="m.end.x" :y2="m.end.y"
              stroke="rgba(0,0,0,0.35)"
              stroke-width="4"
              stroke-linecap="butt"
              vector-effect="non-scaling-stroke"
            />

            <!-- Main measurement line -->
            <line
              :x1="m.start.x" :y1="m.start.y"
              :x2="m.end.x" :y2="m.end.y"
              :stroke="m.color"
              :stroke-width="store.hoveredMeasurementId === m.id || store.selectedMeasurementId === m.id ? 2.5 : 1.5"
              class="measurement-main-line"
              stroke-linecap="butt"
              vector-effect="non-scaling-stroke"
            />


            <!-- Label: dark pill with white monospace text -->
            <g :transform="`translate(${(m.start.x + m.end.x) / 2}, ${(m.start.y + m.end.y) / 2})`">
              <!-- Label background pill -->
              <rect
                :x="-28/zoom" :y="-11/zoom"
                :width="56/zoom" :height="16/zoom"
                fill="rgba(22, 21, 20, 0.85)"
                rx="0"
              />
              <!-- Left accent bar -->
              <rect
                :x="-28/zoom" :y="-11/zoom"
                :width="3/zoom" :height="16/zoom"
                :fill="m.color"
              />
              <!-- Distance text -->
              <text
                :x="0"
                :y="-3/zoom"
                :font-size="9/zoom"
                font-family="'JetBrains Mono', monospace"
                font-weight="500"
                fill="rgba(255,255,255,0.92)"
                text-anchor="middle"
                dominant-baseline="central"
                letter-spacing="0.02em"
              >{{ m.distanceMm.toFixed(1) }} mm</text>
            </g>
          </g>

          <!-- Active measurement (in-progress) -->
          <g v-if="displayActiveMeasurement">
            <!-- Shadow -->
            <line
              :x1="displayActiveMeasurement.start.x" :y1="displayActiveMeasurement.start.y"
              :x2="displayActiveMeasurement.end.x" :y2="displayActiveMeasurement.end.y"
              stroke="rgba(0,0,0,0.3)"
              stroke-width="4"
              stroke-linecap="butt"
              vector-effect="non-scaling-stroke"
            />
            <!-- Red dashed active line -->
            <line
              :x1="displayActiveMeasurement.start.x" :y1="displayActiveMeasurement.start.y"
              :x2="displayActiveMeasurement.end.x" :y2="displayActiveMeasurement.end.y"
              stroke="#C8201C"
              stroke-width="1.5"
              :stroke-dasharray="`${6/zoom},${4/zoom}`"
              class="measurement-active-line"
              stroke-linecap="butt"
              vector-effect="non-scaling-stroke"
            />
            <!-- Live readout pill -->
            <g
              v-if="displayActiveMeasurement.distanceMm > 0"
              :transform="`translate(${(displayActiveMeasurement.start.x + displayActiveMeasurement.end.x) / 2}, ${(displayActiveMeasurement.start.y + displayActiveMeasurement.end.y) / 2})`"
            >
              <rect
                :x="-26/zoom" :y="-11/zoom"
                :width="52/zoom" :height="16/zoom"
                fill="#C8201C"
                rx="0"
              />
              <text
                x="0" :y="-3/zoom"
                :font-size="9/zoom"
                font-family="'JetBrains Mono', monospace"
                font-weight="500"
                fill="white"
                text-anchor="middle"
                dominant-baseline="central"
              >{{ displayActiveMeasurement.distanceMm.toFixed(1) }} mm</text>
            </g>

            <!-- Start indicator square -->
            <rect
              :x="displayActiveMeasurement.start.x - 2/zoom"
              :y="displayActiveMeasurement.start.y - 2/zoom"
              :width="4/zoom"
              :height="4/zoom"
              fill="#C8201C"
            />
          </g>
          </template>
        </template>

        <!-- 2. Overlay Slot -->
        <template #overlays="{ zoom, panX, panY }">
          <template v-if="store.hydrationComplete">
          <!-- 2a. Paper corner handles (square crosshair) -->
          <DraggableHandle
            v-for="(corner, index) in displayCorners"
            :key="'c'+index"
            :x="corner.x"
            :y="corner.y"
            :zoom="zoom"
            :pan-x="panX"
            :pan-y="panY"
            variant="corner"
            @drag-start="(e) => onDragStart(corner, e)"
            @drag-end="onDragEnd"
            @update="(pos, e) => updateCorner(index, pos, e)"
          />

          <!-- 2b. Measurement endpoint handles (diamond) -->
          <template v-for="m in displayMeasurements" :key="'mh'+m.id">
            <DraggableHandle
              :x="m.start.x"
              :y="m.start.y"
              :zoom="zoom"
              :pan-x="panX"
              :pan-y="panY"
              :color="m.color"
              variant="measure"
              @drag-start="(e) => onDragStart(m.start, e)"
              @drag-end="onDragEnd"
              @update="(pos, e) => updateMeasurement(m.id, 'start', pos, e)"
            />
            <DraggableHandle
              :x="m.end.x"
              :y="m.end.y"
              :zoom="zoom"
              :pan-x="panX"
              :pan-y="panY"
              :color="m.color"
              variant="measure"
              @drag-start="(e) => onDragStart(m.end, e)"
              @drag-end="onDragEnd"
              @update="(pos, e) => updateMeasurement(m.id, 'end', pos, e)"
            />
          </template>
          </template>
        </template>
      </CanvasViewer>

      <!-- Right Sidebar -->
      <RightBar />
    </div>

    <!-- Magnifier (Global Overlay) -->
    <Magnifier
      v-if="activeDrag && store.hydrationComplete"
      :source="!store.showCorrected ? store.imageEl : store.correctedCanvas"
      :image-x="activeDrag.imageX"
      :image-y="activeDrag.imageY"
      :screen-x="activeDrag.screenX"
      :screen-y="activeDrag.screenY"
      :zoom="2.5"
    />
  </div>
</template>
