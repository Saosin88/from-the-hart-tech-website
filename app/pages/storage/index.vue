<template>
  <StorageNoAccess v-if="noAccess" />
  <div v-else class="flex justify-center items-center py-12">
    <UIcon name="lucide:loader-2" class="w-8 h-8 animate-spin text-primary" />
  </div>
</template>

<script setup lang="ts">
  const noAccess = ref(false)

  onMounted(() => {
    const authController = useAuthController()

    // Entitlement check is page-level (UX only) — the Route Guard stays
    // authentication-only and the Storage service stays the authoritative gate.
    if (!authController.canUseStorage()) {
      noAccess.value = true
      return
    }

    const principalID = authController.getPrincipalID()

    if (!principalID) {
      navigateTo('/auth/login')
    } else {
      navigateTo(`/storage/${principalID}/`)
    }
  })
</script>
