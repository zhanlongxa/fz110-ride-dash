import type { CapacitorConfig } from '@capacitor/cli';

const webBackup = (process.env.VITE_WEB_BACKUP_URL ?? '').trim()

const config: CapacitorConfig = {
  appId: 'com.example.fz110ridedash',
  appName: 'FZ110仪表',
  webDir: 'dist',
  backgroundColor: '#080907',
  ...(webBackup && { server: { allowNavigation: [new URL(webBackup).host] } }),
};

export default config;
