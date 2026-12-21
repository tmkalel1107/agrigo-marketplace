import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.agrigo.app',
  appName: 'AgriGo',
  webDir: 'frontend',
  bundledWebRuntime: false,
  android: {
    backgroundColor: '#fbfaf5'
  }
};

export default config;
