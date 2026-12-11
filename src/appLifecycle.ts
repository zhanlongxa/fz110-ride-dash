import { Capacitor } from '@capacitor/core'
import { App } from '@capacitor/app'
import { readonly, ref } from 'vue'

const active = ref(document.visibilityState !== 'hidden')
export const appActive = readonly(active)
const listeners = new Set<(active: boolean) => void>()
let initialization: Promise<void> | null = null

function updateActive(value: boolean) {
  if (active.value === value) return
  active.value = value
  for (const listener of listeners) listener(value)
}

export function onAppActivityChange(listener: (active: boolean) => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function initializeAppLifecycle(): Promise<void> {
  if (initialization) return initialization
  initialization = (async () => {
    document.addEventListener('visibilitychange', () => {
      updateActive(document.visibilityState !== 'hidden')
    })
    if (Capacitor.isNativePlatform()) {
      await App.addListener('appStateChange', ({ isActive }) =>
        updateActive(isActive),
      )
      updateActive((await App.getState()).isActive)
    }
  })().catch((error) => {
    initialization = null
    throw error
  })
  return initialization
}
