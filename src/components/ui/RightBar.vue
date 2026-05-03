<script setup lang="ts">
import { ref, computed } from 'vue';
import { useMeasureStore, paperDimensions } from '../../stores/measureStore';
import { useOpenCV } from '../../composables/useOpenCV';
import Button from './Button.vue';

const store = useMeasureStore();
const { loadOpenCV, calibrateLensFromPaper, applyPerspectiveCorrectionFull } = useOpenCV();
const isProcessing = ref(false);

const editingId = ref<string | null>(null);
const editValue = ref('');

const activeStep = computed(() => {
  if (!store.imageSrc) return 1;
  if (store.mode !== 'measuring') return 2;
  return 3;
});

const isMeasuringMode = computed(() => store.mode === 'measuring');
const measuringPaperLabel = computed(() => store.paperSize === 'letter' ? 'Letter' : 'A4');

function cornersChanged(a: { x: number; y: number }[], b: { x: number; y: number }[], epsilon = 0.5) {
  if (a.length !== 4 || b.length !== 4) return false;
  for (let i = 0; i < 4; i++) {
    if (Math.abs(a[i].x - b[i].x) > epsilon || Math.abs(a[i].y - b[i].y) > epsilon) {
      return true;
    }
  }
  return false;
}

const hasAdjustedCorners = computed(() => {
  if (!isMeasuringMode.value) return false;
  return cornersChanged(store.corners, store.flattenedCorners);
});

const scaleIndicatorLabel = computed(() => {
  if (!isMeasuringMode.value) return 'Live';
  return hasAdjustedCorners.value ? 'Adjusted' : 'Live';
});

const scaleIndicatorClass = computed(() => {
  if (scaleIndicatorLabel.value === 'Adjusted') {
    return 'text-[#A56800] bg-[#A56800]/8 border-[#A56800]/20';
  }
  return 'text-[#C8201C] bg-[#C8201C]/8 border-[#C8201C]/20';
});

const lensCorrectionLabel = computed(() => store.lensCorrectionEnabled ? 'On' : 'Off');

function isStepExpanded(step: 1 | 2 | 3) {
  return activeStep.value === step;
}

function startEdit(m: any) {
  editingId.value = m.id;
  editValue.value = m.label;
}

function saveEdit() {
  if (editingId.value) {
    store.updateMeasurementLabel(editingId.value, editValue.value);
    editingId.value = null;
  }
}

function selectMeasurement(id: string) {
  store.selectedMeasurementId = store.selectedMeasurementId === id ? null : id;
}

function downloadCsv() {
  const csv = store.exportMeasurementsCsv();
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `photomeasure-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

async function exportToPng() {
  const photoCanvas = document.querySelector('[data-role="main-photo-canvas"]') as HTMLCanvasElement | null;
  const svg = document.querySelector('[data-role="measurement-svg"]') as SVGSVGElement | null;
  if (!photoCanvas || !svg) return;

  const clonedSvg = svg.cloneNode(true) as SVGSVGElement;
  const mainLines = clonedSvg.querySelectorAll('.measurement-main-line, .measurement-active-line');
  mainLines.forEach((line) => {
    const x1 = Number(line.getAttribute('x1'));
    const y1 = Number(line.getAttribute('y1'));
    const x2 = Number(line.getAttribute('x2'));
    const y2 = Number(line.getAttribute('y2'));
    if (Number.isFinite(x1) && Number.isFinite(y1) && Number.isFinite(x2) && Number.isFinite(y2)) {
      const dx = x2 - x1;
      const dy = y2 - y1;
      const len = Math.hypot(dx, dy);
      if (len > 0.0001) {
        const strokeWidth = Number(line.getAttribute('stroke-width'));
        const trim = Number.isFinite(strokeWidth) ? Math.max(0.75, strokeWidth * 0.5) : 0.75;
        const maxTrim = Math.min(trim, (len * 0.5) - 0.001);
        if (maxTrim > 0) {
          const ux = dx / len;
          const uy = dy / len;
          line.setAttribute('x1', String(x1 + ux * maxTrim));
          line.setAttribute('y1', String(y1 + uy * maxTrim));
          line.setAttribute('x2', String(x2 - ux * maxTrim));
          line.setAttribute('y2', String(y2 - uy * maxTrim));
        }
      }
    }
    line.setAttribute('marker-start', 'url(#measurement-endcap)');
    line.setAttribute('marker-end', 'url(#measurement-endcap)');
  });

  const defs = document.createElementNS('http://www.w3.org/2000/svg', 'defs');
  const marker = document.createElementNS('http://www.w3.org/2000/svg', 'marker');
  marker.setAttribute('id', 'measurement-endcap');
  marker.setAttribute('markerUnits', 'strokeWidth');
  marker.setAttribute('markerWidth', '4');
  marker.setAttribute('markerHeight', '4');
  marker.setAttribute('viewBox', '-2 -2 4 4');
  marker.setAttribute('refX', '1');
  marker.setAttribute('refY', '0');
  marker.setAttribute('orient', 'auto-start-reverse');

  const square = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
  square.setAttribute('x', '-1');
  square.setAttribute('y', '-1');
  square.setAttribute('width', '2');
  square.setAttribute('height', '2');
  square.setAttribute('fill', 'context-stroke');

  marker.appendChild(square);
  defs.appendChild(marker);
  clonedSvg.insertBefore(defs, clonedSvg.firstChild);

  const out = document.createElement('canvas');
  out.width = photoCanvas.width;
  out.height = photoCanvas.height;
  const ctx = out.getContext('2d');
  if (!ctx) return;

  ctx.drawImage(photoCanvas, 0, 0);

  const xml = new XMLSerializer().serializeToString(clonedSvg);
  const blob = new Blob([xml], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);

  await new Promise<void>((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      ctx.drawImage(img, 0, 0);
      URL.revokeObjectURL(url);
      const a = document.createElement('a');
      a.href = out.toDataURL('image/png');
      a.download = `photomeasure-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.png`;
      a.click();
      resolve();
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Failed to render SVG overlay'));
    };
    img.src = url;
  });
}

async function handleConfirmCorners() {
  if (isProcessing.value || !store.imageSrc || store.corners.length !== 4) return;
  isProcessing.value = true;
  const prevInvMatrix = store.fullPerspectiveMatrixInv ? [...store.fullPerspectiveMatrixInv] : null;
  
  try {
    await loadOpenCV();
    
    const img = new Image();
    img.src = store.imageSrc;
    await new Promise((r) => img.onload = r);

    const { k1 } = calibrateLensFromPaper(img);
    store.setLensK1(k1);
    const effectiveK1 = store.lensCorrectionEnabled ? k1 : 0;
    
    const dims = paperDimensions[store.paperSize];
    const { imageData, matrix, invMatrix, pxPerMm } = applyPerspectiveCorrectionFull(
      img, 
      store.corners, 
      0.08, 
      dims.width, 
      dims.height,
      effectiveK1
    );
    
    store.setPerspectiveMatrix(matrix);
    store.setFullPerspectiveMatrices(matrix, invMatrix);
    if (prevInvMatrix) {
      store.remapMeasurements(prevInvMatrix, matrix);
    }
    store.setCorrectedImageData(imageData);
    store.setPixelPerMm(pxPerMm);
    store.flattenedCorners = [...store.corners];
    store.showCorrected = true;
    store.transitionTo('measuring');
    
  } catch (err) {
    console.error('Correction failed:', err);
  } finally {
    isProcessing.value = false;
  }
}

async function handleLensCorrectionToggle(event: Event) {
  const enabled = (event.target as HTMLInputElement).checked;
  store.setLensCorrectionEnabled(enabled);
  if (store.imageSrc && store.corners.length === 4) {
    await handleConfirmCorners();
  }
}
</script>

<template>
  <aside class="w-72 bg-[#F5F4F2] border-l border-[#D4D1CD] flex flex-col flex-shrink-0 z-10">

    <!-- Sidebar Header -->
    <div :class="['px-5 border-b border-[#D4D1CD] bg-white flex-shrink-0', isMeasuringMode ? 'py-3' : 'py-4']">
      <template v-if="!isMeasuringMode">
        <p class="text-[9px] font-semibold tracking-[0.2em] uppercase text-[#9E9A96]">Workflow</p>
        <h2 class="text-base font-bold text-[#161514] mt-0.5 leading-tight">Steps</h2>
      </template>
      <div v-else class="min-h-[22px] flex items-center">
        <p class="text-[10px] font-semibold tracking-[0.12em] uppercase text-[#6B6864]">
          Ready to Measure · {{ measuringPaperLabel }}
        </p>
      </div>
    </div>

    <!-- Steps -->
    <div :class="[isMeasuringMode ? 'flex-1 flex flex-col min-h-0' : 'flex-1 overflow-y-auto']">

      <!-- ─── Step 1: Image Source ─────────────────────────────── -->
      <div :class="['border-b border-[#D4D1CD]', !store.imageSrc ? 'bg-white' : 'bg-[#F5F4F2]']">
        <div :class="['px-5', isMeasuringMode ? 'py-2.5' : 'py-4']">
          <!-- Step label -->
          <div class="flex items-center gap-2" :class="{ 'mb-3': !store.imageSrc && !isMeasuringMode }">
            <span :class="['w-5 h-5 rounded-full flex items-center justify-center text-[9px] font-bold flex-shrink-0 transition-colors', store.imageSrc ? 'bg-[#1A7A4A] text-white' : 'bg-[#161514] text-white']">
              {{ store.imageSrc ? '✓' : '1' }}
            </span>
            <span class="text-[10px] font-semibold tracking-[0.15em] uppercase text-[#161514]">Image Source</span>
          </div>

          <template v-if="isStepExpanded(1) && !store.imageSrc">
            <p class="text-xs text-[#6B6864] leading-relaxed mb-3">
              Upload a photo of an A4 or Letter document placed on a flat surface.
            </p>
          </template>
          <template v-else-if="isStepExpanded(1) && (store.mode === 'image-loaded' || store.mode === 'detecting')">
            <p class="text-xs text-[#1A7A4A] font-medium leading-relaxed mt-2">
              Image loaded successfully.
            </p>
          </template>
          <template v-else-if="store.imageSrc && !isMeasuringMode">
            <p class="text-[10px] font-medium text-[#1A7A4A] uppercase tracking-[0.12em]">Done</p>
          </template>
        </div>
      </div>

      <!-- ─── Step 2: Adjust Corners ─────────────────────────────── -->
      <div v-if="store.mode !== 'idle'" :class="['border-b border-[#D4D1CD]', activeStep === 2 ? 'bg-white' : 'bg-[#F5F4F2]']">
        <div :class="['px-5', isMeasuringMode ? 'py-2.5' : 'py-4']">
          <div class="flex items-center gap-2" :class="{ 'mb-3': isStepExpanded(2) && !isMeasuringMode }">
            <span :class="['w-5 h-5 rounded-full flex items-center justify-center text-[9px] font-bold flex-shrink-0 transition-colors', activeStep > 2 ? 'bg-[#1A7A4A] text-white' : 'bg-[#161514] text-white']">
              {{ activeStep > 2 ? '✓' : '2' }}
            </span>
            <span class="text-[10px] font-semibold tracking-[0.15em] uppercase text-[#161514]">Adjust Corners</span>
          </div>

          <template v-if="isStepExpanded(2)">
            <p class="text-xs text-[#6B6864] leading-relaxed mb-4">
              Drag the blue handles to align the outline with the paper's edges.
            </p>

            <!-- Paper size selector -->
            <div class="mb-4">
              <label class="text-[9px] font-semibold tracking-[0.15em] uppercase text-[#9E9A96] block mb-1.5">Paper Size</label>
              <div class="flex gap-1.5">
                <button
                  v-for="size in ['A4', 'letter'] as const"
                  :key="size"
                  @click="store.setPaperSize(size)"
                  :class="[
                    'flex-1 py-2 text-[10px] font-semibold uppercase tracking-[0.12em] border transition-all duration-150',
                    store.paperSize === size
                      ? 'bg-[#161514] border-[#161514] text-white'
                      : 'bg-white border-[#D4D1CD] text-[#6B6864] hover:border-[#161514] hover:text-[#161514]'
                  ]"
                >
                  {{ size }}
                </button>
              </div>
            </div>

            <!-- Lens correction toggle -->
            <div
              v-if="isStepExpanded(2) || isMeasuringMode"
              class="mb-4 border border-[#D4D1CD] bg-[#F5F4F2] px-3 py-2.5"
            >
              <label class="flex items-center justify-between gap-3 cursor-pointer">
                <span>
                  <span class="text-[9px] font-semibold tracking-[0.15em] uppercase text-[#161514] block">Lens Correction</span>
                  <span class="text-[10px] font-medium text-[#6B6864]">Apply radial undistortion before flattening.</span>
                </span>
                <span class="flex items-center gap-2 shrink-0">
                  <span class="text-[9px] font-bold tracking-[0.12em] uppercase text-[#6B6864]">{{ lensCorrectionLabel }}</span>
                  <input
                    type="checkbox"
                    class="sr-only peer"
                    :checked="store.lensCorrectionEnabled"
                    :disabled="isProcessing"
                    @change="handleLensCorrectionToggle"
                  />
                  <span class="relative h-5 w-9 border border-[#D4D1CD] bg-white transition-colors peer-checked:bg-[#161514] peer-checked:border-[#161514] peer-disabled:opacity-50">
                    <span
                      :class="[
                        'absolute left-0.5 top-0.5 h-3.5 w-3.5 transition-transform',
                        store.lensCorrectionEnabled ? 'translate-x-4 bg-white' : 'bg-[#9E9A96]'
                      ]"
                    ></span>
                  </span>
                </span>
              </label>
            </div>

            <!-- Confirm button -->
            <Button
              v-if="store.mode === 'corners-confirmed' || store.mode === 'detecting' || store.mode === 'image-loaded'"
              variant="primary"
              size="md"
              class="w-full"
              :loading="isProcessing"
              :arrow="!isProcessing"
              @click="handleConfirmCorners"
            >
              Confirm &amp; Calibrate
            </Button>
          </template>
          <template v-else-if="!isMeasuringMode">
            <p class="text-[10px] font-medium text-[#1A7A4A] uppercase tracking-[0.12em]">Done</p>
          </template>
        </div>
      </div>

      <!-- ─── Step 3: Measure ─────────────────────────────── -->
      <div v-if="store.mode === 'measuring'" :class="['border-b border-[#D4D1CD]', activeStep === 3 ? 'bg-white' : 'bg-[#F5F4F2]']">
        <div class="px-5 py-3">
          <div class="flex items-center gap-2" :class="{ 'mb-2': isStepExpanded(3) }">
            <span class="w-5 h-5 rounded-full bg-[#161514] text-white flex items-center justify-center text-[9px] font-bold flex-shrink-0">3</span>
            <span class="text-[10px] font-semibold tracking-[0.15em] uppercase text-[#161514]">Measure</span>
          </div>

          <p v-if="isStepExpanded(3)" class="text-[11px] text-[#6B6864] leading-snug mb-2.5">
            Click two points on the image to create a measurement. Handles can be dragged to adjust.
          </p>

          <!-- Scale readout -->
          <div v-if="isStepExpanded(3)" class="bg-[#F5F4F2] border border-[#D4D1CD] p-2.5 mb-2">
            <div class="flex items-center justify-between mb-0.5">
              <span class="text-[9px] font-semibold tracking-[0.15em] uppercase text-[#9E9A96]">Scale</span>
              <span :class="['text-[8px] font-bold tracking-[0.1em] uppercase px-1.5 py-0.5 border', scaleIndicatorClass]">{{ scaleIndicatorLabel }}</span>
            </div>
            <div class="flex items-baseline gap-1.5">
              <span class="text-lg font-bold font-mono text-[#161514]">{{ store.pixelPerMm?.toFixed(2) }}</span>
              <span class="text-[10px] font-medium text-[#9E9A96]">px / mm</span>
            </div>
          </div>

          <div v-if="isStepExpanded(3)" class="mb-2 border border-[#D4D1CD] bg-[#F5F4F2] px-3 py-2.5">
            <label class="flex items-center justify-between gap-3 cursor-pointer">
              <span>
                <span class="text-[9px] font-semibold tracking-[0.15em] uppercase text-[#161514] block">Lens Correction</span>
                <span class="text-[10px] font-medium text-[#6B6864]">Toggle to recompute calibration.</span>
              </span>
              <span class="flex items-center gap-2 shrink-0">
                <span class="text-[9px] font-bold tracking-[0.12em] uppercase text-[#6B6864]">{{ lensCorrectionLabel }}</span>
                <input
                  type="checkbox"
                  class="sr-only peer"
                  :checked="store.lensCorrectionEnabled"
                  :disabled="isProcessing"
                  @change="handleLensCorrectionToggle"
                />
                <span class="relative h-5 w-9 border border-[#D4D1CD] bg-white transition-colors peer-checked:bg-[#161514] peer-checked:border-[#161514] peer-disabled:opacity-50">
                  <span
                    :class="[
                      'absolute left-0.5 top-0.5 h-3.5 w-3.5 transition-transform',
                      store.lensCorrectionEnabled ? 'translate-x-4 bg-white' : 'bg-[#9E9A96]'
                    ]"
                  ></span>
                </span>
              </span>
            </label>
          </div>

          <!-- Update flattening -->
          <Button
            v-if="isStepExpanded(3)"
            variant="outline"
            size="sm"
            class="w-full"
            :loading="isProcessing"
            :disabled="!hasAdjustedCorners"
            @click="handleConfirmCorners"
          >
            Update Calibration
          </Button>
        </div>
      </div>

      <!-- ─── Measurements List ─────────────────────────────── -->
      <div v-if="store.mode === 'measuring'" class="bg-[#F5F4F2] flex-1 min-h-0 flex flex-col">
        <div class="px-5 py-3 flex-1 min-h-0 flex flex-col">
          <div class="flex items-center justify-between mb-2">
            <span class="text-[9px] font-semibold tracking-[0.15em] uppercase text-[#9E9A96]">Results</span>
            <div class="flex items-center gap-1.5">
              <span class="text-[9px] font-bold tracking-[0.1em] uppercase text-[#161514] bg-[#D4D1CD] px-2 py-0.5">
                {{ store.measurements.length }}
              </span>
              <Button v-if="store.measurements.length > 0" variant="outline" size="sm" class="h-7 px-2" @click="downloadCsv">
                CSV
              </Button>
            </div>
          </div>

          <div v-if="store.measurements.length > 0" class="space-y-1.5 flex-1 min-h-0 overflow-y-auto pr-0.5">
            <div
              v-for="(m, i) in store.measurements"
              :key="m.id"
              class="group flex items-center gap-2 bg-white border border-[#D4D1CD] px-2.5 py-2 hover:border-[#161514] transition-all duration-150"
              @mouseenter="store.hoveredMeasurementId = m.id"
              @mouseleave="store.hoveredMeasurementId = null"
              @click="selectMeasurement(m.id)"
              :style="store.selectedMeasurementId === m.id ? 'border-color:#161514; box-shadow: inset 0 0 0 1px #161514;' : ''"
            >
              <!-- Color dot -->
              <div class="w-2 h-2 rounded-full flex-shrink-0" :style="{ backgroundColor: m.color }"></div>

              <!-- Label + value -->
              <div class="flex-1 min-w-0">
                <div class="flex items-center justify-between gap-2">
                  <div
                    class="text-[8px] font-semibold tracking-[0.15em] uppercase text-[#9E9A96] leading-none truncate cursor-text hover:text-[#161514]"
                    @click.stop="startEdit(m)"
                  >
                    <template v-if="editingId === m.id">
                      <input
                        v-model="editValue"
                        @blur="saveEdit"
                        @keyup.enter="saveEdit"
                        class="bg-white border-b border-[#C8201C] outline-none w-full uppercase"
                        autoFocus
                      />
                    </template>
                    <template v-else>
                      {{ m.label }}
                    </template>
                  </div>
                  <div class="text-sm font-bold font-mono text-[#161514] leading-none whitespace-nowrap">
                    {{ m.distanceMm.toFixed(2) }}<span class="text-[9px] font-medium text-[#9E9A96] ml-1">mm</span>
                  </div>
                </div>
              </div>

              <!-- Delete -->
              <button
                class="w-6 h-6 p-0 flex items-center justify-center border border-[#D4D1CD] bg-white text-[#9E9A96] hover:text-[#C8201C] hover:border-[#C8201C]/40 transition-colors opacity-0 group-hover:opacity-100 shrink-0"
                @click="store.deleteMeasurement(m.id)"
                title="Delete measurement"
              >
                <svg class="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12"/>
                </svg>
              </button>
            </div>
          </div>

          <div v-else class="flex-1 min-h-0 border border-dashed border-[#D4D1CD] bg-white/60 px-3 py-3 text-[11px] leading-relaxed text-[#9E9A96]">
            No measurements yet.
          </div>
        </div>
      </div>

    </div>

    <!-- ─── Footer ─────────────────────────────── -->
    <div class="px-5 py-4 border-t border-[#D4D1CD] flex-shrink-0 bg-white space-y-4">
      <div class="flex gap-2">
        <Button variant="ghost" size="sm" class="flex-1" @click="store.clearAll">
          Reset
        </Button>
        <Button v-if="store.mode === 'measuring'" variant="outline" size="sm" class="flex-1" @click="exportToPng">
          PNG
        </Button>
      </div>
    </div>
  </aside>
</template>
