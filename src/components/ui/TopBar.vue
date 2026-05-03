<script setup lang="ts">
import { ref, watch } from 'vue';
import { useMeasureStore } from '../../stores/measureStore';

const store = useMeasureStore();
function goHome() {
  window.location.href = '/';
}
const fileInput = ref<HTMLInputElement | null>(null);
const workspaceImportInput = ref<HTMLInputElement | null>(null);
const editingWorkspace = ref(false);
const workspaceNameDraft = ref('');
const workspaceInputRef = ref<HTMLInputElement | null>(null);

function handleUpload() {
  fileInput.value?.click();
}

function openWorkspaceImport() {
  workspaceImportInput.value?.click();
}

async function onWorkspaceImportChange(e: Event) {
  const file = (e.target as HTMLInputElement).files?.[0];
  if (!file) return;
  try {
    const json = await file.text();
    const replace = store.imageSrc
      ? window.confirm('Replace current workspace?\nOK = Replace current\nCancel = Import as new')
      : false;
    const result = await store.importWorkspaceFromJson(json, replace ? { replaceWorkspaceId: store.workspaceId } : {});
    if (result.id) {
      window.dispatchEvent(new CustomEvent('app-toast', { detail: { type: 'success', message: replace ? 'Workspace replaced.' : 'Workspace imported.' } }));
      if (!replace || result.id !== store.workspaceId) {
        store.openWorkspace(result.id);
      }
    } else if (result.error) {
      window.dispatchEvent(new CustomEvent('app-toast', { detail: { type: 'error', message: result.error } }));
    }
  } finally {
    (e.target as HTMLInputElement).value = '';
  }
}

function onFileChange(e: Event) {
  const file = (e.target as HTMLInputElement).files?.[0];
  if (!file) return;
  store.setImageFromFile(file);
  (e.target as HTMLInputElement).value = '';
}

function openWorkspaceChooser() {
  store.refreshWorkspaceList();
  store.setWorkspaceChooserOpen(true);
}

async function createWorkspace() {
  const id = await store.createWorkspace();
  store.openWorkspace(id);
}

async function exportCurrentWorkspace() {
  const json = await store.exportWorkspaceAsJson(store.workspaceId);
  if (!json) {
    window.dispatchEvent(new CustomEvent('app-toast', { detail: { type: 'error', message: 'Nothing to export.' } }));
    return;
  }
  const safeName = (store.workspaceName || `workspace-${store.workspaceId.slice(0, 8)}`)
    .replace(/[^a-z0-9-_]+/gi, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase() || 'workspace';
  const blob = new Blob([json], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${safeName}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
  window.dispatchEvent(new CustomEvent('app-toast', { detail: { type: 'success', message: 'Workspace exported.' } }));
}

function handleRemoveImage() {
  if (!store.imageSrc) return;
  const ok = window.confirm('Remove the current image?');
  if (!ok) return;
  store.setImage(null);
}

function startWorkspaceRename() {
  workspaceNameDraft.value = store.workspaceName;
  editingWorkspace.value = true;
  requestAnimationFrame(() => workspaceInputRef.value?.focus());
}

async function saveWorkspaceRename() {
  if (!editingWorkspace.value) return;
  const next = workspaceNameDraft.value.trim();
  if (next) {
    await store.renameCurrentWorkspace(next);
  }
  editingWorkspace.value = false;
}

function cancelWorkspaceRename() {
  workspaceNameDraft.value = store.workspaceName;
  editingWorkspace.value = false;
}

watch(() => store.workspaceName, (name) => {
  if (!editingWorkspace.value) workspaceNameDraft.value = name;
}, { immediate: true });
</script>

<template>
  <header class="h-14 bg-white border-b border-[#D4D1CD] px-6 grid grid-cols-[1fr_auto_1fr] items-center z-20 flex-shrink-0 gap-4">
    <!-- Brand -->
    <button class="flex items-center gap-3 min-w-0 hover:opacity-70 transition-opacity cursor-pointer" @click="goHome">
      <!-- Icon mark: two crossed ruler lines -->
      <div class="w-8 h-8 flex items-center justify-center">
        <svg width="28" height="28" viewBox="0 0 28 28" fill="none" xmlns="http://www.w3.org/2000/svg">
          <rect x="1" y="1" width="26" height="26" rx="2" stroke="#161514" stroke-width="1.5"/>
          <line x1="7" y1="14" x2="21" y2="14" stroke="#C8201C" stroke-width="1.5" stroke-linecap="round"/>
          <line x1="14" y1="7" x2="14" y2="21" stroke="#C8201C" stroke-width="1.5" stroke-linecap="round"/>
          <circle cx="14" cy="14" r="2" fill="#161514"/>
        </svg>
      </div>
      <h1 class="text-sm font-bold tracking-[0.15em] uppercase text-[#161514] leading-none !m-0">PhotoMeasure</h1>
    </button>

    <!-- Workspace title center -->
    <div class="min-w-[280px] max-w-[480px] justify-self-center">
      <div v-if="!editingWorkspace" class="h-9 border border-[#D4D1CD] bg-[#F8F7F5] px-3 flex items-center gap-2">
        <button class="flex-1 text-left text-[12px] font-semibold text-[#161514] truncate" @click="startWorkspaceRename" :title="store.workspaceName">
          {{ store.workspaceName }}
        </button>
        <button class="text-[10px] text-[#9E9A96] hover:text-[#161514]" @click="startWorkspaceRename" title="Rename workspace">Rename</button>
      </div>
      <div v-else class="h-9 border border-[#161514] bg-white px-2 flex items-center gap-2">
        <input
          ref="workspaceInputRef"
          v-model="workspaceNameDraft"
          maxlength="20"
          class="flex-1 h-7 px-2 text-[12px] border border-[#D4D1CD]"
          @keyup.enter="saveWorkspaceRename"
          @keyup.esc="cancelWorkspaceRename"
          @blur="saveWorkspaceRename"
        />
        <button class="text-[10px] text-[#6B6864] hover:text-[#161514]" @mousedown.prevent @click="saveWorkspaceRename">Save</button>
      </div>
    </div>

    <!-- Right: Action Cards -->
    <div class="flex items-center gap-3 justify-self-end">
      <input
        type="file"
        ref="fileInput"
        class="hidden"
        accept="image/*"
        @change="onFileChange"
      />
      <input
        type="file"
        ref="workspaceImportInput"
        class="hidden"
        accept="application/json,.json"
        @change="onWorkspaceImportChange"
      />

      <div class="bg-[#ECE9E5] border border-[#D4D1CD] rounded-[10px] p-1.5 flex items-center gap-1.5">
        <button
          class="h-8 px-3 border border-[#BFBAB5] bg-white text-[#4B4743] text-[10px] font-semibold uppercase tracking-[0.14em] hover:border-[#161514] hover:text-[#161514] transition-colors cursor-pointer rounded-[4px]"
          @click="openWorkspaceChooser"
        >
          Manage
        </button>
        <button
          class="h-8 px-3 border border-[#BFBAB5] bg-white text-[#4B4743] text-[10px] font-semibold uppercase tracking-[0.14em] hover:border-[#161514] hover:text-[#161514] transition-colors cursor-pointer rounded-[4px]"
          @click="openWorkspaceImport"
        >
          Load
        </button>
        <button
          class="h-8 px-3 border border-[#BFBAB5] bg-white text-[#4B4743] text-[10px] font-semibold uppercase tracking-[0.14em] hover:border-[#161514] hover:text-[#161514] transition-colors cursor-pointer rounded-[4px]"
          @click="exportCurrentWorkspace"
        >
          Save
        </button>
        <button
          class="h-8 px-3 border border-[#BFBAB5] bg-white text-[#4B4743] text-[10px] font-semibold uppercase tracking-[0.14em] hover:border-[#161514] hover:text-[#161514] transition-colors cursor-pointer rounded-[4px]"
          @click="createWorkspace"
        >
          New
        </button>
      </div>

      <div class="bg-[#ECE9E5] border border-[#D4D1CD] rounded-[10px] p-1.5 flex items-center gap-1.5">
        <button
          class="h-8 px-3 border border-[#BFBAB5] bg-white text-[#4B4743] text-[10px] font-semibold uppercase tracking-[0.14em] hover:border-[#161514] hover:text-[#161514] transition-colors cursor-pointer rounded-[4px]"
          @click="handleUpload"
        >
          Open
        </button>
        <button
          v-if="store.imageSrc"
          class="h-8 px-3 border border-[#D7B2B2] bg-white text-[#C8201C] text-[10px] font-semibold uppercase tracking-[0.14em] hover:bg-[#C8201C] hover:text-white transition-colors cursor-pointer rounded-[4px]"
          @click="handleRemoveImage"
        >
          Remove
        </button>
      </div>
    </div>
  </header>
</template>
