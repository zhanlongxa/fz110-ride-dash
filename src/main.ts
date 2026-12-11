import { createApp } from 'vue'
import App from './App.vue'
import { installNativeBluetooth } from './nativeBle'
import { initializeAppLifecycle } from './appLifecycle'
import 'dialog-polyfill/dist/dialog-polyfill.css'
import './style.css'

// App launches locally, including offline. The web backup is an explicit choice.
void initializeAppLifecycle().catch((error) =>
  console.error('应用状态监听失败', error),
)
void installNativeBluetooth().catch((error) =>
  console.error('原生蓝牙初始化失败', error),
)
createApp(App).mount('#app')
