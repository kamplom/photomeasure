<script setup lang="ts">
import { ref, computed, watch, nextTick, onMounted, onUnmounted } from 'vue';
import { useMeasureStore } from '../../stores/measureStore';
import { useOpenCV } from '../../composables/useOpenCV';
import { useScanic } from '../../composables/useScanic';
import CanvasToolbar from './CanvasToolbar.vue';

const props = defineProps<{
  showCorrected: boolean;
}>();

const store = useMeasureStore();
const { transformPoint } = useOpenCV();
const { detectDocumentCorners } = useScanic();

const canvasContainer = ref<HTMLDivElement | null>(null);
const canvas = ref<HTMLCanvasElement | null>(null);
const zoom = ref(1);
const panX = ref(0);
const panY = ref(0);

const isDragging = ref(false);
const hasDragged = ref(false);
const dragOrigin = ref({ x: 0, y: 0 });
const panOrigin = ref({ x: 0, y: 0 });
const spaceDown = ref(false);
const isDropActive = ref(false);
const dragDepth = ref(0);

// Cache container dimensions to avoid layout thrashing
const containerWidth = ref(0);
const containerHeight = ref(0);

let resizeObserver: ResizeObserver | null = null;

const imageStyle = computed(() => {
  const isFlattened = props.showCorrected && store.correctedImageData;
  const w = isFlattened ? store.correctedImageData!.width : activeImage.value?.width;
  const h = isFlattened ? store.correctedImageData!.height : activeImage.value?.height;

  return {
    transform: `translate(${panX.value}px, ${panY.value}px) scale(${zoom.value})`,
    transformOrigin: '0 0',
    position: 'absolute' as const,
    top: '0',
    left: '0',
    width: w ? `${w}px` : '0px',
    height: h ? `${h}px` : '0px',
    willChange: 'transform',
  };
});

// Coordinate transform for the SVG internal group
const svgTransform = computed(() => {
  return `translate(${panX.value}px, ${panY.value}px) scale(${zoom.value})`;
});

function handleKeyDown(e: KeyboardEvent) {
  const target = e.target as HTMLElement | null;
  const typing = !!target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable);
  if (typing) return;

  if (e.code === 'Space' && !e.repeat) { e.preventDefault(); spaceDown.value = true; }
  
  // Zoom shortcuts
  if (e.key === '+' || e.key === '=') { e.preventDefault(); zoomAtCenter(1.2); }
  if (e.key === '-' || e.key === '_') { e.preventDefault(); zoomAtCenter(0.8); }
  if (e.key.toLowerCase() === 'f' || e.key === '0') { e.preventDefault(); fitToWindow(); }
}
function handleKeyUp(e: KeyboardEvent) {
  if (e.code === 'Space') spaceDown.value = false;
}

function handleDragOver(e: DragEvent) {
  const types = e.dataTransfer?.types;
  const hasFiles = !!types && Array.from(types).includes('Files');
  if (!hasFiles) return;
  e.preventDefault();
  if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
}

function handleDragEnter(e: DragEvent) {
  const types = e.dataTransfer?.types;
  const hasFiles = !!types && Array.from(types).includes('Files');
  if (!hasFiles) return;
  e.preventDefault();
  dragDepth.value += 1;
  isDropActive.value = true;
}

function handleDragLeave(e: DragEvent) {
  const types = e.dataTransfer?.types;
  const hasFiles = !!types && Array.from(types).includes('Files');
  if (!hasFiles) return;
  e.preventDefault();
  dragDepth.value = Math.max(0, dragDepth.value - 1);
  if (dragDepth.value === 0) isDropActive.value = false;
}

function handleDrop(e: DragEvent) {
  const types = e.dataTransfer?.types;
  const hasFiles = !!types && Array.from(types).includes('Files');
  if (!hasFiles) return;
  e.preventDefault();
  dragDepth.value = 0;
  isDropActive.value = false;
  const file = e.dataTransfer?.files?.[0];
  if (!file || !file.type.startsWith('image/')) return;
  store.setImageFromFile(file);
}

onMounted(() => {
  window.addEventListener('keydown', handleKeyDown);
  window.addEventListener('keyup', handleKeyUp);
  
  if (canvasContainer.value) {
    resizeObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        containerWidth.value = entry.contentRect.width;
        containerHeight.value = entry.contentRect.height;
      }
    });
    resizeObserver.observe(canvasContainer.value);
  }
});

onUnmounted(() => {
  window.removeEventListener('keydown', handleKeyDown);
  window.removeEventListener('keyup', handleKeyUp);
  if (resizeObserver) resizeObserver.disconnect();
});

function fitToWindow() {
  const container = canvasContainer.value;
  const img = activeImage.value;
  if (!container || !img) return;
  const pad = 40;
  
  const isFlattened = props.showCorrected && store.correctedImageData;
  const w = isFlattened ? store.correctedImageData!.width : img.width;
  const h = isFlattened ? store.correctedImageData!.height : img.height;

  const z = Math.min(
    (container.clientWidth  - pad * 2) / w,
    (container.clientHeight - pad * 2) / h,
    1
  );
  zoom.value = z;
  panX.value = Math.round((container.clientWidth  - w  * z) / 2);
  panY.value = Math.round((container.clientHeight - h * z) / 2);
}

function zoomAtCenter(factor: number) {
  const container = canvasContainer.value;
  if (!container) return;
  
  const mx = container.clientWidth / 2;
  const my = container.clientHeight / 2;
  
  const newZoom = Math.min(Math.max(zoom.value * factor, 0.05), 16);
  panX.value = mx - ((mx - panX.value) / zoom.value) * newZoom;
  panY.value = my - ((my - panY.value) / zoom.value) * newZoom;
  zoom.value = newZoom;
}

function redrawCanvas() {
  if (!canvas.value || !activeImage.value) return;
  const ctx = canvas.value.getContext('2d');
  if (!ctx) return;

  if (props.showCorrected && store.correctedImageData) {
    canvas.value.width = store.correctedImageData.width;
    canvas.value.height = store.correctedImageData.height;
    ctx.putImageData(store.correctedImageData, 0, 0);
  } else {
    canvas.value.width = activeImage.value.width;
    canvas.value.height = activeImage.value.height;
    ctx.clearRect(0, 0, activeImage.value.width, activeImage.value.height);
    ctx.drawImage(activeImage.value, 0, 0);
  }
}

// Seamless View Toggling
watch(() => props.showCorrected, (isNowFlattened) => {
  const container = canvasContainer.value;
  const img = activeImage.value;
  
  // If we don't have enough data to be "smart", just fit to window
  if (!container || !img || !store.fullPerspectiveMatrix || !store.correctedImageData) {
    redrawCanvas();
    nextTick(fitToWindow);
    return;
  }

  // 1. Capture screen center in CURRENT image coordinates
  const sCX = container.clientWidth / 2;
  const sCY = container.clientHeight / 2;
  const oldImagePt = {
    x: (sCX - panX.value) / zoom.value,
    y: (sCY - panY.value) / zoom.value
  };

  // 2. Project to NEW image coordinates
  let newImagePt;
  let scaleRatio;

  if (isNowFlattened) {
    // Moving Original -> Flattened
    newImagePt = transformPoint(oldImagePt, store.fullPerspectiveMatrix);
    // Correct for change in pixel density (Flattened image width vs Original image width)
    scaleRatio = store.correctedImageData.width / img.width;
    zoom.value = zoom.value / scaleRatio;
  } else {
    // Moving Flattened -> Original
    if (!store.fullPerspectiveMatrixInv) { redrawCanvas(); nextTick(fitToWindow); return; }
    newImagePt = transformPoint(oldImagePt, store.fullPerspectiveMatrixInv);
    scaleRatio = img.width / store.correctedImageData.width;
    zoom.value = zoom.value / scaleRatio;
  }

  // 3. Apply changes
  redrawCanvas();
  panX.value = sCX - newImagePt.x * zoom.value;
  panY.value = sCY - newImagePt.y * zoom.value;
});

watch(() => store.correctedImageData, () => {
  if (props.showCorrected) {
    redrawCanvas();
    nextTick(fitToWindow);
  }
});

async function runAutoDetection() {
  if (!activeImage.value) return;
  store.transitionTo('detecting');
  const corners = await detectDocumentCorners(activeImage.value);
  if (corners && corners.length === 4) {
    store.setCorners(corners);
  } else {
    store.transitionTo('image-loaded');
  }
}

const activeImage = computed(() => store.imageEl);

watch(() => store.imageEl, (newImg) => {
  if (newImg) {
    nextTick(() => {
      redrawCanvas();
      fitToWindow();
      // Only auto-detect if we don't have corners (e.g. fresh upload)
      if (store.corners.length === 0) runAutoDetection();
    });
  }
}, { immediate: true });

function handleWheel(e: WheelEvent) {
  e.preventDefault();
  const container = canvasContainer.value;
  if (!container) return;

  const rect = container.getBoundingClientRect();
  const mx = e.clientX - rect.left;
  const my = e.clientY - rect.top;

  const step = e.ctrlKey ? 0.05 : 0.1;
  const factor = e.deltaY < 0 ? 1 + step : 1 / (1 + step);
  const newZoom = Math.min(Math.max(zoom.value * factor, 0.05), 16);

  panX.value = mx - ((mx - panX.value) / zoom.value) * newZoom;
  panY.value = my - ((my - panY.value) / zoom.value) * newZoom;
  zoom.value = newZoom;
}

function handlePointerDown(e: PointerEvent) {
  if ((e.target as HTMLElement).closest('.draggable-handle')) return;
  if ((e.target as HTMLElement).closest('.canvas-toolbar')) return;
  if (e.button !== 0 && e.button !== 1) return;
  e.preventDefault();
  isDragging.value = true;
  hasDragged.value = false;
  dragOrigin.value = { x: e.clientX, y: e.clientY };
  panOrigin.value  = { x: panX.value, y: panY.value };
  (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
}

function handlePointerMove(e: PointerEvent) {
  if (isDragging.value) {
    const dx = e.clientX - dragOrigin.value.x;
    const dy = e.clientY - dragOrigin.value.y;
    if (!hasDragged.value && Math.hypot(dx, dy) > 4) hasDragged.value = true;
    panX.value = panOrigin.value.x + dx;
    panY.value = panOrigin.value.y + dy;
  } else if (store.calibrated && canvas.value) {
    // Live update for measurement line
    const rect = canvas.value.getBoundingClientRect();
    let x = (e.clientX - rect.left) / zoom.value;
    let y = (e.clientY - rect.top)  / zoom.value;

    if (!props.showCorrected && store.fullPerspectiveMatrix) {
      const pt = transformPoint({ x, y }, store.fullPerspectiveMatrix);
      x = pt.x;
      y = pt.y;
    }
    store.updateActiveMeasurement({ x, y });
  }
}

function handlePointerUp(e: PointerEvent) {
  if (!isDragging.value) return;
  isDragging.value = false;
  if (!hasDragged.value) {
    handleCanvasClick(e);
  }
}

function handleCanvasClick(e: MouseEvent | PointerEvent) {
  if (!store.calibrated || !canvas.value) return;

  const rect = canvas.value.getBoundingClientRect();
  let x = (e.clientX - rect.left) / zoom.value;
  let y = (e.clientY - rect.top)  / zoom.value;

  if (!props.showCorrected) {
    if (!store.fullPerspectiveMatrix) return;
    const pt = transformPoint({ x, y }, store.fullPerspectiveMatrix);
    x = pt.x;
    y = pt.y;
  }

  store.addMeasurementPoint({ x, y });
}

defineExpose({
  fitToWindow,
  redrawCanvas,
  zoom,
  activeImage,
});
</script>

<template>
  <div 
    class="flex-1 relative overflow-hidden flex flex-col" 
    style="background:#1A1A1A" 
    ref="canvasContainer" 
    @wheel.prevent="handleWheel" 
    @dblclick="fitToWindow"
    @dragenter="handleDragEnter"
    @dragover="handleDragOver"
    @dragleave="handleDragLeave"
    @drop="handleDrop"
  >
    
    <div v-if="!activeImage && store.hydrationComplete" class="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2">
      <slot name="empty">
        <div class="text-center pointer-events-none">
          <p class="text-sm font-semibold tracking-[0.15em] uppercase text-white/25">Ready to Measure</p>
          <p class="text-xs font-medium tracking-[0.1em] uppercase text-white/12 mt-2">Load a photo to begin</p>
        </div>
      </slot>
    </div>

    <div 
      v-else
      class="flex-1 relative overflow-hidden pb-10"
      :style="{ cursor: isDragging ? 'grabbing' : (spaceDown ? 'grab' : (store.canMeasure ? 'crosshair' : undefined)) }"
      @pointerdown="handlePointerDown"
      @pointermove="handlePointerMove"
      @pointerup="handlePointerUp"
    >
      <!-- The Photo Layer -->
      <canvas ref="canvas" data-role="main-photo-canvas" :style="imageStyle" class="block bg-white shadow-2xl"></canvas>
      
      <!-- The UI Layer (SVG) - No CSS scale on the svg itself to keep it sharp -->
      <svg 
        v-if="activeImage" 
        data-role="measurement-svg" 
        class="absolute inset-0 w-full h-full pointer-events-none overflow-visible"
      >
        <!-- The group handles the coordinate system transformation -->
        <g :style="{ transform: svgTransform }">
          <slot name="svg" :zoom="zoom"></slot>
        </g>
      </svg>
      
      <!-- The Handle Layer (HTML) - No CSS scale on this div to keep handles sharp -->
      <div class="absolute inset-0 pointer-events-none">
        <slot name="overlays" :zoom="zoom" :pan-x="panX" :pan-y="panY"></slot>
      </div>
    </div>

    <!-- Floating Toolbar -->
    <CanvasToolbar 
      v-if="activeImage"
      class="canvas-toolbar"
      :zoom="zoom"
      @zoom-in="zoomAtCenter(1.2)"
      @zoom-out="zoomAtCenter(0.8)"
      @fit="fitToWindow"
    />

    <div
      v-if="isDropActive"
      class="absolute inset-0 z-50 pointer-events-none flex items-center justify-center"
      style="background: rgba(0,0,0,0.42);"
    >
      <div class="px-6 py-4 border border-white/35 bg-black/45 text-center">
        <p class="text-[10px] font-semibold tracking-[0.16em] uppercase text-white/85">Drop Image to Load</p>
        <p class="text-[9px] font-medium tracking-[0.08em] uppercase text-white/55 mt-1">PNG, JPG, WEBP, HEIC*</p>
      </div>
    </div>
  </div>
</template>
