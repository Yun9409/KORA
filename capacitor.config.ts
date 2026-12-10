import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.korastudio.app',
  appName: 'Kora Studio',
  webDir: 'dist',
  server: {
    // http://localhost is a W3C Secure Context on Android WebView (keeps WebCrypto AES-GCM & IndexedDB working)
    // while allowing cleartext HTTP calls to local LAN PCs (ComfyUI 8188, Forge 7860, llama.cpp 8080) without Mixed Content blocks!
    androidScheme: 'http',
    hostname: 'localhost',
    cleartext: true,
  },
  android: {
    allowMixedContent: true,
    backgroundColor: '#0E1014',
    captureInput: false,
    webContentsDebuggingEnabled: process.env.KORA_DEBUG_WEBVIEW === 'true',
  },
  plugins: {
    CapacitorHttp: {
      // Routes cross-origin HTTPS/HTTP requests through Android native OkHttp/HttpURLConnection (no browser CORS issues)
      enabled: true,
    },
  },
};

export default config;
