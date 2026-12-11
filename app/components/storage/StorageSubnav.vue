<template>
  <nav class="mb-6 flex items-center gap-1 border-b border-neutral-200 dark:border-neutral-700" aria-label="Storage sections">
    <NuxtLink
      v-for="link in links"
      :key="link.to"
      :to="link.to"
      :aria-current="link.active ? 'page' : undefined"
      class="-mb-px border-b-2 px-4 py-2 text-sm font-medium transition-colors"
      :class="
        link.active
          ? 'border-primary text-primary'
          : 'border-transparent text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-neutral-100'
      "
    >
      {{ link.label }}
    </NuxtLink>
  </nav>
</template>

<script setup lang="ts">
  const props = defineProps<{
    ownerId: string
    active: 'browse' | 'timeline' | 'trash'
  }>()

  const base = computed(() => `/storage/${props.ownerId}`)

  const links = computed(() => [
    { label: 'Browse', to: `${base.value}/`, active: props.active === 'browse' },
    { label: 'Timeline', to: `${base.value}/media`, active: props.active === 'timeline' },
    { label: 'Trash', to: `${base.value}/trash`, active: props.active === 'trash' },
  ])
</script>
