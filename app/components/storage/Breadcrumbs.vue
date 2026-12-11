<template>
  <nav class="mb-6" aria-label="Breadcrumb">
    <ol class="flex flex-wrap items-center gap-y-1 text-sm">
      <li>
        <NuxtLink :to="`/storage/${ownerId}/`" class="text-primary hover:underline flex items-center">
          <UIcon name="lucide:hard-drive" class="w-4 h-4 mr-1" aria-hidden="true" />
          My Storage
        </NuxtLink>
      </li>
      <li v-for="(crumb, index) in breadcrumb" :key="crumb.item_id" class="flex items-center">
        <UIcon name="lucide:chevron-right" class="w-4 h-4 mx-2 text-neutral-400" aria-hidden="true" />
        <span v-if="index === breadcrumb.length - 1" class="text-neutral-600 dark:text-neutral-400" aria-current="page">
          {{ crumb.name }}
        </span>
        <NuxtLink v-else :to="`/storage/${ownerId}/${crumb.item_id}/`" class="text-primary hover:underline">
          {{ crumb.name }}
        </NuxtLink>
      </li>
    </ol>
  </nav>
</template>

<script setup lang="ts">
  import type { BreadcrumbEntry } from '~/app/types/storage'

  defineProps<{
    ownerId: string
    breadcrumb: BreadcrumbEntry[]
  }>()
</script>
