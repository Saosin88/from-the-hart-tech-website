<template>
  <StorageNoAccess v-if="noAccess" />
  <section v-else-if="ownerId" class="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
    <StorageSubnav :owner-id="ownerId" active="browse" />

    <!-- Trailing slash = folder browse. vue-router's matcher ignores the slash
         (strict: false) but route.path preserves it, so it is the only signal. -->
    <StorageBrowser v-if="isFolderRoute" :key="itemId" :owner-id="ownerId" :folder-id="itemId" />

    <StorageFileViewer
      v-else
      :owner-id="ownerId"
      :item-id="itemId"
      @close="closeDetail"
      @folder-detected="redirectToFolder"
      @forbidden="handleForbidden"
    />
  </section>
</template>

<script setup lang="ts">
  const route = useRoute()
  const { noAccess, check } = useStorageGuard()

  const ownerId = ref('')

  const isFolderRoute = computed(() => route.path.endsWith('/'))
  const itemId = computed(() => String(route.params.item ?? ''))

  function closeDetail() {
    navigateTo(`/storage/${ownerId.value}/`, { replace: true })
  }

  function redirectToFolder(folderId: string) {
    // Vue Router treats `/x/y` → `/x/y/` as the same location and aborts it,
    // so the folder form must be forced through.
    useRouter().replace({ path: `/storage/${ownerId.value}/${folderId}/`, force: true })
  }

  function handleForbidden() {
    noAccess.value = true
  }

  onMounted(() => {
    const actingId = check(String(route.params.owner))
    if (actingId) ownerId.value = actingId
  })
</script>
