import { defineStore } from 'pinia'
import { ref } from 'vue'
import { listActions } from '@/api'
import { useSettingsStore } from '@/stores/settings'
import type { MultiavatarAction } from '@/types'

export const useActionsStore = defineStore('actions', () => {
  const settings = useSettingsStore()
  const actions = ref<MultiavatarAction[]>([])
  const loading = ref(false)

  async function fetchAll() {
    loading.value = true
    try {
      actions.value = await listActions(settings.serviceConfig)
    } finally {
      loading.value = false
    }
  }

  return { actions, loading, fetchAll }
})
