<template>
  <StorageNoAccess v-if="noAccess" />
  <section v-else-if="ownerId" class="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
    <StorageSubnav :owner-id="ownerId" active="browse" />
    <StorageBrowser :owner-id="ownerId" />
  </section>
</template>

<script setup lang="ts">
  const route = useRoute()
  const { noAccess, check } = useStorageGuard()

  const ownerId = ref('')

  onMounted(() => {
    const actingId = check(String(route.params.owner))
    if (actingId) ownerId.value = actingId
  })
</script>
