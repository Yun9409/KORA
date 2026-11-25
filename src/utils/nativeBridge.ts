import type { EngineSettings } from '../types/studio';

export interface NativeAndroidBridge {
  platform: 'android-apk';
  getStorageInfo?: () => Promise<{ freeGB: number; totalGB: number; appUsedMB: number }>;
  loadLocalModel?: (path: string, engine: string, options: Record<string, unknown>) => Promise<{ ok: boolean; message: string }>;
  runSdCppConvert?: (args: Record<string, unknown>) => Promise<{ ok: boolean; outputPath: string }>;
  listDownloadFolder?: () => Promise<Array<{ name: string; sizeBytes: number; path: string }>>;
}

declare global {
  interface Window {
    KoraNativeBridge?: NativeAndroidBridge;
    Capacitor?: {
      isNativePlatform?: () => boolean;
      getPlatform?: () => string;
    };
  }
}

export function detectRuntimeEnvironment(): {
  isAndroidApk: boolean;
  hasNativeJni: boolean;
  label: string;
} {
  if (typeof window === 'undefined') {
    return { isAndroidApk: false, hasNativeJni: false, label: '웹 프리뷰' };
  }
  const hasNativeJni = Boolean(window.KoraNativeBridge);
  const isCapNative = Boolean(window.Capacitor?.isNativePlatform?.());
  const isAndroidApk = hasNativeJni || isCapNative;

  return {
    isAndroidApk,
    hasNativeJni,
    label: hasNativeJni
      ? 'Android APK (JNI 네이티브 연결됨)'
      : isCapNative
        ? 'Android APK (Capacitor WebView)'
        : '웹 / LAN 브릿지 모드 (APK 래핑 호환)',
  };
}

export function generateCapacitorConfig(settings: EngineSettings): string {
  return `import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.korastudio.app',
  appName: '코라 스튜디오',
  webDir: 'dist',
  server: {
    androidScheme: 'http',
    cleartext: true,
    allowNavigation: [
      '127.0.0.1',
      'localhost',
      '192.168.*',
      '10.*'
    ]
  },
  android: {
    allowMixedContent: true,
    backgroundColor: '#0B0C0F',
    webContentsDebuggingEnabled: false
  },
  plugins: {
    KoraLocalEngine: {
      storageMode: '${settings.storageLocation}',
      maxStorageBudgetGB: ${settings.mobileStorageBudgetGB},
      hardwareBackend: '${settings.hardwareBackend}',
      kvCacheQuant: '${settings.kvCacheQuant}',
      flashAttention: ${settings.flashAttention},
      sharedBaseReuse: ${settings.sharedBaseReuse},
      lanApiPort: ${settings.lanApiPort}
    }
  }
};

export default config;
`;
}

export function generateAndroidManifestSnippet(settings: EngineSettings): string {
  return `<!-- AndroidManifest.xml (APK 래핑 필수 권한 및 로컬 JNI/NPU 설정) -->
<uses-permission android:name="android.permission.INTERNET" />
<uses-permission android:name="android.permission.ACCESS_NETWORK_STATE" />
<uses-permission android:name="android.permission.READ_EXTERNAL_STORAGE" android:maxSdkVersion="32" />
<uses-permission android:name="android.permission.READ_MEDIA_IMAGES" />
<uses-permission android:name="android.permission.READ_MEDIA_VIDEO" />
${
  settings.storageLocation === 'shared_download'
    ? '<!-- 공용 Download/KoraStudio 및 Local Dream 모델 폴더 공유용 -->\n<uses-permission android:name="android.permission.MANAGE_EXTERNAL_STORAGE" />'
    : '<!-- 앱 전용 프라이빗 저장소 사용 (추가 파일 접근 권한 불필요) -->'
}

<application
    android:usesCleartextTraffic="true"
    android:largeHeap="true"
    android:extractNativeLibs="true">
    <!-- Qualcomm QNN HTP (NPU) & Vulkan / OpenCL 가속 라이브러리 -->
    <uses-native-library android:name="libcdsprpc.so" android:required="false" />
    <uses-native-library android:name="libOpenCL.so" android:required="false" />
</application>`;
}
