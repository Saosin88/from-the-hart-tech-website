<template>
  <StorageNoAccess v-if="noAccess" />
  <div v-else class="flex justify-center items-center py-12">
    <UIcon name="lucide:loader-2" class="w-8 h-8 animate-spin text-primary" aria-hidden="true" />
  </div>
</template>

<script setup lang="ts">
  const { noAccess, check } = useStorageGuard()

  onMounted(() => {
    const actingId = check()

    if (actingId) {
      navigateTo(`/storage/${actingId}/`, { replace: true })
    }
  })
</script>
