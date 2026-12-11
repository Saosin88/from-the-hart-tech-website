<template>
  <div class="text-center py-12">
    <UIcon :name="icon" class="w-16 h-16 mx-auto text-neutral-300 dark:text-neutral-600 mb-4" aria-hidden="true" />
    <p class="text-lg font-medium text-neutral-900 dark:text-neutral-100">{{ title }}</p>
    <p v-if="message" class="mt-2 text-sm text-neutral-600 dark:text-neutral-400">{{ message }}</p>
    <div v-if="$slots.default" class="mt-4">
      <slot />
    </div>
  </div>
</template>

<script setup lang="ts">
  withDefaults(
    defineProps<{
      icon?: string
      title: string
      message?: string
    }>(),
    { icon: 'lucide:folder-open' },
  )
</script>
