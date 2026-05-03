<script setup lang="ts">
interface Props {
  variant?: 'primary' | 'secondary' | 'outline' | 'danger' | 'ghost';
  size?: 'sm' | 'md' | 'lg';
  loading?: boolean;
  disabled?: boolean;
  type?: 'button' | 'submit' | 'reset';
  arrow?: boolean;
}

const props = withDefaults(defineProps<Props>(), {
  variant: 'outline',
  size: 'md',
  loading: false,
  disabled: false,
  type: 'button',
  arrow: false,
});

defineEmits(['click']);
</script>

<template>
  <button
    :type="type"
    :disabled="disabled || loading"
    :class="[
      // Base — uppercase, tracked, barlow weight
      'inline-flex items-center justify-center gap-2',
      'font-semibold uppercase tracking-widest',
      'border transition-all duration-150 cursor-pointer',
      'disabled:opacity-40 disabled:pointer-events-none',
      'active:scale-[0.97]',
      // Sizes
      size === 'sm' && 'px-3 py-1.5 text-[10px]',
      size === 'md' && 'px-5 py-2.5 text-[11px]',
      size === 'lg' && 'px-7 py-3.5 text-xs',
      // Variants
      variant === 'outline' && 'bg-white border-[#D4D1CD] text-[#161514] hover:border-[#161514] hover:bg-[#F5F4F2]',
      variant === 'primary' && 'bg-[#C8201C] border-[#C8201C] text-white hover:bg-[#A81917] hover:border-[#A81917]',
      variant === 'secondary' && 'bg-[#F5F4F2] border-[#D4D1CD] text-[#161514] hover:bg-[#EDEBE8] hover:border-[#A09C98]',
      variant === 'ghost' && 'bg-transparent border-transparent text-[#6B6864] hover:text-[#161514] hover:bg-[#F5F4F2] hover:border-[#D4D1CD]',
      variant === 'danger' && 'bg-white border-[#D4D1CD] text-[#C8201C] hover:bg-[#C8201C] hover:border-[#C8201C] hover:text-white',
    ]"
    @click="$emit('click', $event)"
  >
    <!-- Loading Spinner -->
    <svg v-if="loading" class="animate-spin h-3.5 w-3.5 text-current" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
      <circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4"></circle>
      <path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
    </svg>

    <!-- Slot -->
    <slot />

    <!-- Arrow (for CTA buttons) -->
    <svg v-if="arrow && !loading" class="h-3 w-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.5" d="M5 12h14M13 6l6 6-6 6"/>
    </svg>
  </button>
</template>