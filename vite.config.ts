import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import basicSsl from '@vitejs/plugin-basic-ssl'

const webBackup = (process.env.VITE_WEB_BACKUP_URL ?? '').trim()

export default defineConfig({
  plugins: [vue(), basicSsl()],
  define: {
    __WEB_BACKUP_URL__: JSON.stringify(
      webBackup && !webBackup.endsWith('/') ? `${webBackup}/` : webBackup,
    ),
  },
  server: { host: true, port: 5173 },
  preview: { host: true, port: 4173 },
})
