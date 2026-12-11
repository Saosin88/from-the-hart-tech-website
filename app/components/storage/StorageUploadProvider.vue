<template />

<script setup lang="ts">
  // Renderless: the default layout persists across navigation, so this single
  // watcher keeps the queue's polling in sync with the current route for the
  // whole app lifetime.
  const route = useRoute()
  const queue = useStorageUploadQueue()

  watch(
    () => route.path,
    path => queue.setActive(path === '/storage' || path.startsWith('/storage/')),
    { immediate: true },
  )
</script>
