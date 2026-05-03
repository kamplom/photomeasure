<script setup lang="ts">
import { ref, watch, onMounted, onUnmounted, computed } from 'vue';

const props = defineProps<{
  imageX: number;
  imageY: number;
  source: HTMLImageElement | HTMLCanvasElement | null;
  size?: number;
  zoom?: number;
  screenX: number;
  screenY: number;
}>();

const canvasRef = ref<HTMLCanvasElement | null>(null);

// SIZE = the square image canvas dimension
// LABEL_H = height of the info strip below the image
const SIZE = props.size || 180;
const ZOOM = props.zoom || 2.5;
const LABEL_H = 22;
// Total widget height = image square + label strip
const TOTAL_H = SIZE + LABEL_H;
const VIEWPORT_PAD = 8;
const CURSOR_GAP = 16;

let rafId: number | null = null;

const magnifierStyle = computed(() => {
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1920;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 1080;

  const minLeft = VIEWPORT_PAD;
  const maxLeft = Math.max(VIEWPORT_PAD, vw - SIZE - VIEWPORT_PAD);
  const left = Math.min(Math.max(props.screenX - SIZE / 2, minLeft), maxLeft);

  const aboveTop = props.screenY - TOTAL_H - CURSOR_GAP;
  const belowTop = props.screenY + CURSOR_GAP;
  const canPlaceAbove = aboveTop >= VIEWPORT_PAD;
  const canPlaceBelow = belowTop <= vh - TOTAL_H - VIEWPORT_PAD;

  let top = canPlaceAbove || !canPlaceBelow ? aboveTop : belowTop;
  top = Math.min(Math.max(top, VIEWPORT_PAD), Math.max(VIEWPORT_PAD, vh - TOTAL_H - VIEWPORT_PAD));

  return {
    width: `${SIZE}px`,
    height: `${TOTAL_H}px`,
    left: `${left}px`,
    top: `${top}px`,
    willChange: 'left, top',
    border: '1px solid rgba(255,255,255,0.18)',
    boxShadow: '0 12px 40px rgba(0,0,0,0.7), 0 0 0 1px rgba(200,32,28,0.35)',
  } as const;
});

function drawMagnifier() {
  if (!canvasRef.value || !props.source) return;
  const ctx = canvasRef.value.getContext('2d', { alpha: false });
  if (!ctx) return;

  const sourceSize = SIZE / ZOOM;
  const cx = SIZE / 2;
  const cy = SIZE / 2;

  // Draw the zoomed image patch — fills the full SIZE×SIZE canvas
  ctx.drawImage(
    props.source,
    props.imageX - sourceSize / 2,
    props.imageY - sourceSize / 2,
    sourceSize, sourceSize,
    0, 0, SIZE, SIZE
  );

  // Subtle dark vignette at edges
  const grad = ctx.createRadialGradient(cx, cy, SIZE * 0.28, cx, cy, SIZE * 0.72);
  grad.addColorStop(0, 'rgba(0,0,0,0)');
  grad.addColorStop(1, 'rgba(0,0,0,0.28)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, SIZE, SIZE);

  const TIP = 58; // px of red at each arm tip

  // ── White centre sections ──────────────────────────────────────
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.75)';
  ctx.lineWidth = 1.25;
  ctx.beginPath();
  // horizontal centre
  ctx.moveTo(TIP,        cy);
  ctx.lineTo(SIZE - TIP, cy);
  // vertical centre
  ctx.moveTo(cx, TIP);
  ctx.lineTo(cx, SIZE - TIP);
  ctx.stroke();

  // ── Red tip sections (outer ~18px on each arm) ─────────────────
  ctx.strokeStyle = 'rgba(200, 32, 28, 0.75)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  // left tip
  ctx.moveTo(0,         cy);
  ctx.lineTo(TIP,       cy);
  // right tip
  ctx.moveTo(SIZE - TIP, cy);
  ctx.lineTo(SIZE,       cy);
  // top tip
  ctx.moveTo(cx, 0);
  ctx.lineTo(cx, TIP);
  // bottom tip
  ctx.moveTo(cx, SIZE - TIP);
  ctx.lineTo(cx, SIZE);
  ctx.stroke();
}

function requestDraw() {
  if (rafId !== null) return;
  rafId = requestAnimationFrame(() => {
    drawMagnifier();
    rafId = null;
  });
}

watch([() => props.imageX, () => props.imageY, () => props.source], requestDraw);
onMounted(requestDraw);
onUnmounted(() => {
  if (rafId !== null) cancelAnimationFrame(rafId);
});
</script>

<template>
  <!--
    Outer wrapper = square image (SIZE × SIZE) + label strip (LABEL_H) below.
    The image canvas fills the top square exactly — no overlap.
  -->
  <div
    class="fixed pointer-events-none z-[100] flex flex-col"
    :style="magnifierStyle"
  >
    <!-- Square image canvas — fills width, height = SIZE exactly -->
    <canvas
      ref="canvasRef"
      :width="SIZE"
      :height="SIZE"
      class="block flex-shrink-0"
      :style="{ width: `${SIZE}px`, height: `${SIZE}px`, display: 'block' }"
    />

    <!-- Label strip — sits below the image, not over it -->
    <div
      class="flex items-center justify-between px-2 flex-shrink-0"
      :style="{
        height: `${LABEL_H}px`,
        background: 'rgba(22,21,20,0.92)',
        borderTop: '1px solid rgba(255,255,255,0.1)',
      }"
    >
      <span style="font-family:'JetBrains Mono',monospace; font-size:8px; color:rgba(255,255,255,0.35); letter-spacing:0.08em; text-transform:uppercase;">
        ×{{ ZOOM }}
      </span>
      <span style="font-family:'JetBrains Mono',monospace; font-size:8px; color:rgba(200,32,28,0.75); letter-spacing:0.05em;">
        {{ Math.round(imageX) }}, {{ Math.round(imageY) }}
      </span>
    </div>
  </div>
</template>
