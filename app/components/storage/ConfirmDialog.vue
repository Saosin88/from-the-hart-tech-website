<template>
  <UModal :open="isOpen" :title="title" @update:open="!$event && $emit('close')">
    <template #body>
      <p class="text-sm text-neutral-700 dark:text-neutral-300">{{ message }}</p>
      <ul v-if="details.length" class="mt-3 space-y-1 text-sm text-neutral-600 dark:text-neutral-400">
        <li v-for="(detail, index) in details" :key="index">{{ detail }}</li>
      </ul>
      <p v-if="error" class="mt-3 text-sm text-red-600 dark:text-red-400">{{ error }}</p>
    </template>
    <template #footer>
      <UButton v-if="showCancel" color="neutral" variant="ghost" @click="$emit('close')">Cancel</UButton>
      <UButton :color="danger ? 'error' : 'primary'" :loading="pending" @click="$emit('confirm')">
        {{ confirmLabel }}
      </UButton>
    </template>
  </UModal>
</template>

<script setup lang="ts">
  withDefaults(
    defineProps<{
      isOpen: boolean
      title: string
      message: string
      confirmLabel?: string
      danger?: boolean
      pending?: boolean
      showCancel?: boolean
      details?: string[]
      error?: string | null
    }>(),
    {
      confirmLabel: 'Confirm',
      danger: false,
      pending: false,
      showCancel: true,
      details: () => [],
      error: null,
    },
  )

  defineEmits<{
    confirm: []
    close: []
  }>()
</script>
