<script setup lang="ts">
import { computed } from 'vue';

const props = defineProps<{
  x: number;
  y: number;
  zoom: number;
  panX: number;
  panY: number;
  color?: string;
  /** 'corner' = paper calibration handle (square, white)
   *  'measure' = measurement endpoint (square crosshair, colored) */
  variant?: 'corner' | 'measure';
}>();

const emit = defineEmits<{
  (e: 'update', pos: { x: number; y: number }, ev: PointerEvent): void;
  (e: 'drag-start', ev: PointerEvent): void;
  (e: 'drag-end'): void;
}>();

let startX = 0;
let startY = 0;
let initialX = 0;
let initialY = 0;

// Scale the handle size inversely with zoom so it stays a fixed screen size
// Calculate screen position directly to avoid parent scaling artifacts
const style = computed(() => {
  const screenX = props.x * props.zoom + props.panX;
  const screenY = props.y * props.zoom + props.panY;
  
  return {
    transform: `translate(${screenX}px, ${screenY}px) translate(-50%, -50%)`,
    position: 'absolute' as const,
    left: '0',
    top: '0',
    willChange: 'transform',
  };
});


// Handles stay at a constant size on screen
const visualStyle = computed(() => ({
  // No transform: scale(...) needed here because the parent isn't scaled anymore!
  // We just define the container size as we want it on screen.
}));

// For the corner variant the fill color is always white
// For measure handles we use the measurement color
const isMeasure = computed(() => props.variant === 'measure');
const accentColor = computed(() => props.color || '#ffffff');
const measureRingStyle = computed(() => ({
  borderColor: accentColor.value,
  backgroundColor: accentColor.value,
  opacity: 0.2,
}));
const measureDotStyle = computed(() => ({
  backgroundColor: accentColor.value,
}));
const measureCrosshairStyle = computed(() => ({
  backgroundColor: accentColor.value,
  opacity: 0.45,
}));

function handlePointerDown(e: PointerEvent) {
  (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  startX = e.clientX;
  startY = e.clientY;
  initialX = props.x;
  initialY = props.y;
  emit('drag-start', e);
}

function handlePointerMove(e: PointerEvent) {
  if (e.buttons !== 1) return;
  const dx = e.clientX - startX;
  const dy = e.clientY - startY;
  emit('update', {
    x: initialX + dx / props.zoom,
    y: initialY + dy / props.zoom,
  }, e);
}

function handlePointerUp() {
  emit('drag-end');
}
</script>

<template>
  <!--
    Corner handle: square crosshair marker (paper calibration)
    Measure handle: square crosshair marker (measurement lines)
  -->
  <div
    class="draggable-handle absolute cursor-move pointer-events-auto"
    :style="style"
    @pointerdown.stop="handlePointerDown"
    @pointermove="handlePointerMove"
    @pointerup="handlePointerUp"
    @pointercancel="handlePointerUp"
  >

    <!-- CORNER variant: precision square crosshair -->
    <template v-if="!isMeasure">
      <div class="relative w-6 h-6 flex items-center justify-center group" :style="visualStyle">
        <!-- Outer square ring -->
        <div
          class="absolute inset-0 border border-white/80 transition-all duration-100 group-hover:border-white group-active:border-white"
          style="background: rgba(255,255,255,0.08);"
        ></div>
        <!-- Inner center dot -->
        <div class="w-1 h-1 bg-white rounded-none opacity-90 group-hover:opacity-100"></div>
        <!-- Crosshair arms (CSS only) -->
        <div class="absolute left-1/2 top-0 bottom-0 w-px bg-white/40 -translate-x-1/2 group-hover:bg-white/70"></div>
        <div class="absolute top-1/2 left-0 right-0 h-px bg-white/40 -translate-y-1/2 group-hover:bg-white/70"></div>
      </div>
    </template>

    <!-- MEASURE variant: square crosshair (same as corner, colored) -->
    <template v-else>
      <div class="relative w-6 h-6 flex items-center justify-center group" :style="visualStyle">
        <!-- Outer square ring -->
        <div
          class="absolute inset-0 border transition-all duration-100 group-hover:border-white group-active:border-white"
          :style="measureRingStyle"
        ></div>
        <!-- Inner center dot -->
        <div
          class="w-1 h-1 opacity-90 group-hover:opacity-100"
          :style="measureDotStyle"
        ></div>
        <!-- Crosshair arms -->
        <div
          class="absolute left-1/2 top-0 bottom-0 w-px -translate-x-1/2 group-hover:opacity-70"
          :style="measureCrosshairStyle"
        ></div>
        <div
          class="absolute top-1/2 left-0 right-0 h-px -translate-y-1/2 group-hover:opacity-70"
          :style="measureCrosshairStyle"
        ></div>
      </div>
    </template>

  </div>
</template>
