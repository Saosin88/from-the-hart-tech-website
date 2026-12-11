<template>
  <UModal :open="isOpen" :title="title" @update:open="!$event && $emit('close')">
    <template #body>
      <UInput
        v-model="name"
        :placeholder="placeholder"
        aria-label="Item name"
        autofocus
        @keyup.enter="submit"
      />
      <p v-if="error" class="mt-2 text-sm text-red-600 dark:text-red-400">{{ error }}</p>
    </template>
    <template #footer>
      <UButton color="neutral" variant="ghost" @click="$emit('close')">Cancel</UButton>
      <UButton :loading="pending" @click="submit">{{ confirmLabel }}</UButton>
    </template>
  </UModal>
</template>

<script setup lang="ts">
  const props = withDefaults(
    defineProps<{
      isOpen: boolean
      currentName?: string
      title?: string
      confirmLabel?: string
      placeholder?: string
      pending?: boolean
      error?: string | null
    }>(),
    {
      currentName: '',
      title: 'Rename',
      confirmLabel: 'Save',
      placeholder: 'Name',
      pending: false,
      error: null,
    },
  )

  const emit = defineEmits<{
    save: [name: string]
    close: []
  }>()

  const name = ref(props.currentName)

  watch(
    () => [props.isOpen, props.currentName],
    () => {
      if (props.isOpen) name.value = props.currentName
    },
  )

  function submit() {
    emit('save', name.value.trim())
  }
</script>
