<script setup lang="ts">
import { useMeasureStore } from '../../stores/measureStore';

const props = defineProps<{
  zoom: number;
}>();

const emit = defineEmits(['zoom-in', 'zoom-out', 'fit']);
const store = useMeasureStore();
</script>

<template>
  <!--
    Grounded toolbar: sits flush at the bottom of the canvas container.
    Full width, clearly part of the chrome — no floating pill.
  -->
  <div class="canvas-toolbar absolute bottom-0 left-0 right-0 h-10 bg-[#111111]/90 backdrop-blur-sm border-t border-white/10 flex items-center px-4 gap-0 z-40 pointer-events-auto">

    <!-- View Switcher (when corrected image exists or can be restored) -->
    <template v-if="store.hasCorrectedImage">
      <div class="flex items-center gap-px mr-4">
        <button
          @click="store.showCorrected = false"
          :class="[
            'px-4 h-6 text-[9px] font-semibold uppercase tracking-[0.15em] transition-all duration-150',
            !store.showCorrected
              ? 'bg-white text-[#161514]'
              : 'text-white/50 hover:text-white/80'
          ]"
        >
          Original
        </button>
        <button
          @click="store.showCorrected = true"
          :class="[
            'px-4 h-6 text-[9px] font-semibold uppercase tracking-[0.15em] transition-all duration-150',
            store.showCorrected
              ? 'bg-white text-[#161514]'
              : 'text-white/50 hover:text-white/80'
          ]"
        >
          Flattened
        </button>
      </div>

      <!-- Divider -->
      <div class="w-px h-5 bg-white/15 mr-4"></div>
    </template>

    <!-- Zoom Controls -->
    <div class="flex items-center gap-1">
      <button
        @click="emit('zoom-out')"
        class="w-7 h-7 flex items-center justify-center text-white/60 hover:text-white transition-colors"
        title="Zoom out"
      >
        <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.5" d="M20 12H4"/>
        </svg>
      </button>

      <button
        @click="emit('fit')"
        class="min-w-[52px] h-6 px-2 text-[10px] font-mono font-medium text-white/70 hover:text-white hover:bg-white/10 transition-all text-center tabular-nums"
        title="Fit to window"
      >
        {{ Math.round(zoom * 100) }}%
      </button>

      <button
        @click="emit('zoom-in')"
        class="w-7 h-7 flex items-center justify-center text-white/60 hover:text-white transition-colors"
        title="Zoom in"
      >
        <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.5" d="M12 4v16m8-8H4"/>
        </svg>
      </button>
    </div>

    <!-- Divider -->
    <div class="w-px h-5 bg-white/15 mx-3"></div>

    <!-- Fit button -->
    <button
      @click="emit('fit')"
      class="h-6 px-3 text-[9px] font-semibold uppercase tracking-[0.15em] text-white/50 hover:text-white transition-colors"
    >
      Fit
    </button>

    <!-- Spacer -->
    <div class="flex-1"></div>

    <!-- Right-side status: Shortcut hints -->
    <div class="flex items-center gap-6">
      <div class="hidden md:flex items-center gap-4 text-[8px] font-bold tracking-[0.1em] text-white/30 uppercase font-mono">
        <div class="flex gap-1.5"><span class="text-white/50 bg-white/10 px-1 rounded-sm border border-white/10">SPC</span> PAN</div>
        <div class="flex gap-1.5"><span class="text-white/50 bg-white/10 px-1 rounded-sm border border-white/10">ESC</span> CANCEL</div>
        <div class="flex gap-1.5"><span class="text-white/50 bg-white/10 px-1 rounded-sm border border-white/10">+/-</span> ZOOM</div>
        <div class="flex gap-1.5"><span class="text-white/50 bg-white/10 px-1 rounded-sm border border-white/10">F</span> FIT</div>
      </div>

      <div class="w-px h-4 bg-white/10"></div>

      <span class="text-[10px] font-bold font-mono text-white/40 tracking-wider">
        {{ Math.round(zoom * 100) }}%
      </span>
    </div>
  </div>
</template>
