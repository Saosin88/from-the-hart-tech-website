<template>
  <div class="mb-4 flex flex-wrap items-center gap-2 rounded-lg border border-neutral-200 bg-neutral-50 p-3 dark:border-neutral-700 dark:bg-neutral-800">
    <span class="text-sm text-neutral-700 dark:text-neutral-300">{{ count }} selected</span>

    <UButton size="sm" color="neutral" variant="ghost" :disabled="total === 0" @click="$emit('selectAll')">
      {{ allSelected ? 'Clear' : 'Select all' }}
    </UButton>

    <UButton size="sm" color="neutral" variant="outline" :disabled="count === 0" @click="$emit('move')">
      Move to…
    </UButton>
    <UButton size="sm" color="neutral" variant="outline" :disabled="count === 0" @click="$emit('trash')">
      Trash
    </UButton>
    <UButton size="sm" color="error" variant="outline" :disabled="count === 0" @click="$emit('delete')">
      Delete
    </UButton>
    <UButton size="sm" color="neutral" variant="ghost" class="ml-auto" @click="$emit('cancel')">Cancel</UButton>
  </div>
</template>

<script setup lang="ts">
  defineProps<{
    count: number
    /** Number of selectable items on the page. */
    total: number
    allSelected: boolean
  }>()

  defineEmits<{
    delete: []
    trash: []
    move: []
    cancel: []
    selectAll: []
  }>()
</script>
