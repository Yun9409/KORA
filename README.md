# RONA AI

로컬 AI 모델(LLM · 이미지 생성)과 캐릭터 채팅, 미니앱을 한곳에서 다루는 모듈형 온디바이스 AI 스튜디오입니다.  
A modular on-device AI studio for local AI models (LLM & image generation), character chat, and mini-apps.

---

## 비영리 개인 프로젝트 안내 (Notice & Disclaimer)

- 본 저장소(`RONA-AI`)는 개인 학습 및 개인 사용(OTA 업데이트 포함)을 목적으로 제작된 비영리 프로젝트입니다.
- 본 프로젝트는 특정 게임, 기업 또는 지식재산권(IP) 보유자와 어떠한 제휴·후원·공식적 관계도 없으며, 공식 저작물 에셋을 포함하지 않습니다.
- 포함된 서드파티 오픈소스 및 데이터 에셋의 저작권 고지는 [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md)를 참고해 주세요.

### English Notice

- This repository (`RONA-AI`) is a non-commercial project created for personal learning and personal use (including OTA updates).
- This project is not affiliated with, sponsored by, endorsed by, or officially connected to any specific game, company, or intellectual property (IP) holder, and it does not include any official copyrighted assets.
- For copyright notices and license attributions of included third-party open-source software and data assets, please refer to [THIRD_PARTY_LICENSES.md](./THIRD_PARTY_LICENSES.md).

---

## Third-Party Licenses / 서드파티 라이선스

본 프로젝트는 아래 주요 오픈소스 소프트웨어, SDK, 네이티브 엔진 및 공개 데이터 에셋을 포함·링크·빌드·참조합니다. 서드파티 구성요소를 제외한 고유 소스 코드는 별도 오픈소스 라이선스 없이 권리를 유보하며(All Rights Reserved), 전체 원문 고지는 [THIRD_PARTY_LICENSES.md](./THIRD_PARTY_LICENSES.md)에서 확인할 수 있습니다.

### 주요 구성요소 요약 (Key Components)

| 프로젝트 / 데이터셋 | 공식 출처 | 라이선스 | 용도 / 비고 |
| --- | --- | --- | --- |
| React, Vite, Tailwind CSS, Capacitor | [facebook/react](https://github.com/facebook/react) · [vitejs/vite](https://github.com/vitejs/vite) · [tailwindlabs/tailwindcss](https://github.com/tailwindlabs/tailwindcss) · [ionic-team/capacitor](https://github.com/ionic-team/capacitor) | MIT | 웹 UI, 번들러, Android 하이브리드 앱 셸 |
| `llama.cpp` (`ggml`, PR `#28446` 포함) | [ggml-org/llama.cpp](https://github.com/ggml-org/llama.cpp) | MIT | CI ARM64 네이티브 온디바이스 LLM 엔진 (`libllama_server.so`, Hexagon DSP) |
| `stable-diffusion.cpp` (`ggml` 포함) | [leejet/stable-diffusion.cpp](https://github.com/leejet/stable-diffusion.cpp) | MIT | CI ARM64 네이티브 온디바이스 이미지 생성 엔진 (`libsd_server.so`, `libsd_cli.so`) |
| Khronos Vulkan / SPIR-V / OpenCL SDK | [KhronosGroup](https://github.com/KhronosGroup) | MIT / Apache-2.0 | Vulkan·OpenCL GPU 백엔드 헤더 및 ICD Loader |
| Google AI Edge `LiteRT-LM` | [google-ai-edge/LiteRT-LM](https://github.com/google-ai-edge/LiteRT-LM) | Apache-2.0 | Android 온디바이스 `.litertlm` 추론 런타임 |
| Google ML Kit GenAI APIs | [Google ML Kit GenAI Terms](https://developers.google.com/ml-kit/genai-terms) | ML Kit / GenAI API Terms | Android AICore(Gemini Nano) 프롬프트·요약·임베딩 등 연동 |
| `RisuAI` (내장 번들) | [kwaroran/RisuAI](https://github.com/kwaroran/RisuAI) | **GPL-3.0** | CI 패치·빌드 내장 미니앱(`/risu/`, `risu-bundle.zip`) · 패치 소스 본 저장소 공개 |
| `mengod-hf/danbooru-tags-kr` & BetterWaifu KR | [mengod-hf/danbooru-tags-kr](https://huggingface.co/datasets/mengod-hf/danbooru-tags-kr) | **CC BY-SA 4.0** (한국어 설명부) | 한국어 Danbooru 태그 자동완성 사전 (`public/tags/*.csv`) |
| `@layla-network/sdk` 규격 / `GameNative` | [l3utterfly/layla-sdk](https://github.com/l3utterfly/layla-sdk) · [utkarshdalal/GameNative](https://github.com/utkarshdalal/GameNative) | MIT / GPL-3.0 | 자체 호환 브릿지 구현(미번들) / 외부 앱 선택 Intent 실행(미번들) |

<details>
<summary><strong>전체 서드파티 라이선스 상세 보기 (Full Third-Party Licenses &amp; Notices)</strong></summary>

### 1. 웹 프론트엔드·서버 프레임워크 및 라이브러리 (`package.json`)

#### 런타임 의존성 (`dependencies`)

| 프로젝트명 | 공식 저장소 URL | 라이선스 종류 | 사용 위치 |
| --- | --- | --- | --- |
| React & React DOM (`react`, `react-dom`) | https://github.com/facebook/react | MIT | `package.json`, `src/` 전체 UI |
| Vite (`vite`) | https://github.com/vitejs/vite | MIT | `package.json`, `vite.config.ts`, `server.ts` |
| `@vitejs/plugin-react` | https://github.com/vitejs/vite-plugin-react | MIT | `package.json`, `vite.config.ts` |
| Tailwind CSS (`tailwindcss`, `@tailwindcss/vite`) | https://github.com/tailwindlabs/tailwindcss | MIT | `package.json`, `vite.config.ts`, `src/index.css` |
| Capacitor (`@capacitor/core`, `@capacitor/android`, `@capacitor/cli`) | https://github.com/ionic-team/capacitor | MIT | `package.json`, `capacitor.config.ts`, `android/` |
| Google Gen AI JS SDK (`@google/genai`) | https://github.com/googleapis/js-genai | Apache-2.0 | `package.json`, `server.ts` |
| Anime.js (`animejs`) | https://github.com/juliangarnier/anime | MIT | `package.json`, `src/utils/animeMotion.ts` |
| Motion (`motion`) | https://github.com/motiondivision/motion | MIT | `package.json`, `src/components/` |
| Lucide React (`lucide-react`) | https://github.com/lucide-icons/lucide | ISC | `package.json`, `src/components/` 아이콘 |
| fflate (`fflate`) | https://github.com/101arrowz/fflate | MIT | `package.json`, `src/utils/risupCodec.ts`, `src/utils/fileParsers.ts`, `src/utils/cartridgeStore.ts` |
| Express (`express`) | https://github.com/expressjs/express | MIT | `package.json`, `server.ts` |
| dotenv (`dotenv`) | https://github.com/motdotla/dotenv | BSD-2-Clause | `package.json`, `server.ts` |

#### 개발·빌드·테스트 의존성 (`devDependencies`)

| 프로젝트명 | 공식 저장소 URL | 라이선스 종류 | 사용 위치 |
| --- | --- | --- | --- |
| TypeScript (`typescript`) | https://github.com/microsoft/TypeScript | Apache-2.0 | `package.json`, `tsconfig.json` |
| esbuild (`esbuild`) | https://github.com/evanw/esbuild | MIT | `package.json` (번들링/트랜스파일 도구) |
| tsx (`tsx`) | https://github.com/privatenumber/tsx | MIT | `package.json` (`npm run dev` 실행기) |
| Autoprefixer (`autoprefixer`) | https://github.com/postcss/autoprefixer | MIT | `package.json` (CSS 벤더 프리픽스) |
| Playwright (`playwright`) | https://github.com/microsoft/playwright | Apache-2.0 | `package.json` (브라우저 테스트 도구) |
| DefinitelyTyped (`@types/express`, `@types/node`, `@types/react`, `@types/react-dom`) | https://github.com/DefinitelyTyped/DefinitelyTyped | MIT | `package.json` (TypeScript 타입 선언) |

### 2. Android / Native SDK 및 Gradle 의존성 (`android/app/build.gradle`, `android/build.gradle`)

| 프로젝트명 | 공식 저장소 URL | 라이선스 종류 | 사용 위치 |
| --- | --- | --- | --- |
| AndroidX Libraries (`appcompat`, `coordinatorlayout`, `core-splashscreen`, `activity`, `core`, `fragment`, `webkit`, `test.ext:junit`, `espresso-core`) | https://github.com/androidx/androidx | Apache-2.0 | `android/app/build.gradle`, `android/variables.gradle`, `android/app/src/main/java/com/korastudio/app/` |
| Capacitor Android (`:capacitor-android`) | https://github.com/ionic-team/capacitor | MIT | `android/app/build.gradle`, `android/capacitor.settings.gradle`, `MainActivity.java`, `KoraOnDevicePlugin.java` |
| Google AI Edge LiteRT-LM (`com.google.ai.edge.litertlm:litertlm-android`) | https://github.com/google-ai-edge/LiteRT-LM | Apache-2.0 | `android/app/build.gradle`, `.github/workflows/build-android-apk.yml`, `KoraOnDevicePlugin.java` |
| Google ML Kit GenAI APIs (`genai-prompt`, `genai-agent`, `genai-speech-recognition`, `genai-speech-translation`, `genai-text-to-speech`, `genai-image-description`, `genai-summarization`, `genai-proofreading`, `genai-rewriting`, `genai-embedding`) | https://developers.google.com/ml-kit/genai-terms | Google ML Kit Terms of Service & GenAI API Additional Terms (Proprietary SDK) | `android/app/build.gradle`, `KoraAiCoreBridge.java`, `KoraMlKitGenAiBridge.kt` |
| Guava `ListenableFuture` (ML Kit / AndroidX 전이 의존성) | https://github.com/google/guava | Apache-2.0 | `KoraAiCoreBridge.java` (`com.google.common.util.concurrent.ListenableFuture`) |
| Android Gradle Plugin (`com.android.tools.build:gradle`) | https://android.googlesource.com/platform/tools/base/ | Apache-2.0 | `android/build.gradle` |
| Gradle Wrapper (`gradle-9.8.2`) | https://github.com/gradle/gradle | Apache-2.0 | `android/gradlew`, `android/gradlew.bat`, `android/gradle/wrapper/` |
| Kotlin Gradle Plugin & Compose Compiler (`org.jetbrains.kotlin:*`) | https://github.com/JetBrains/kotlin | Apache-2.0 | `android/build.gradle`, `KoraMlKitGenAiBridge.kt` |
| Google Services Gradle Plugin (`com.google.gms:google-services`) | https://github.com/google/play-services-plugins | Apache-2.0 | `android/build.gradle`, `android/app/build.gradle` (선택 적용) |
| JUnit 4 (`junit:junit`) | https://github.com/junit-team/junit4 | EPL-1.0 | `android/app/build.gradle`, `android/app/src/test/` |

### 3. CI 네이티브 엔진, SDK 헤더, 툴체인 및 내장 미니앱 (`.github/workflows/build-android-apk.yml`)

| 프로젝트명 | 공식 저장소 URL | 라이선스 종류 | 사용 위치 및 빌드 방식 |
| --- | --- | --- | --- |
| `llama.cpp` (포함: `ggml` 및 Adreno OpenCL QK-Norm/RoPE 퓨전 PR `#28446`) | https://github.com/ggml-org/llama.cpp | MIT | `.github/workflows/build-android-apk.yml` (ARM64 정적 빌드 `libllama_server.so`, Hexagon DSP `libggml-htp*.so`, FastRPC 폴백·크래시 로거 패치 및 `stable-diffusion.cpp` 내장 `ggml-opencl` 커널 패치 참고) |
| `stable-diffusion.cpp` (서브모듈 `ggml` 포함) | https://github.com/leejet/stable-diffusion.cpp | MIT | `.github/workflows/build-android-apk.yml` (ARM64 정적 빌드 `libsd_server.so`, `libsd_cli.so`; Adreno OpenCL·DiT LoRA·크래시 로거 패치 적용) |
| Khronos `SPIRV-Headers` | https://github.com/KhronosGroup/SPIRV-Headers | MIT (Khronos Modified MIT) | `.github/workflows/build-android-apk.yml` (Vulkan 셰이더 빌드용 헤더) |
| Khronos `Vulkan-Headers` | https://github.com/KhronosGroup/Vulkan-Headers | Apache-2.0 OR MIT | `.github/workflows/build-android-apk.yml` (Vulkan 백엔드 빌드용 헤더) |
| Khronos `OpenCL-Headers` | https://github.com/KhronosGroup/OpenCL-Headers | Apache-2.0 | `.github/workflows/build-android-apk.yml` (OpenCL 백엔드 및 Android 직접 `dlopen` 래퍼 컴파일용 헤더) |
| Khronos `OpenCL-ICD-Loader` | https://github.com/KhronosGroup/OpenCL-ICD-Loader | Apache-2.0 | `.github/workflows/build-android-apk.yml` (`llama.cpp` Adreno OpenCL 정적 링크 `libOpenCL.a`) |
| Snapdragon Toolchain Container (`ghcr.io/snapdragon-toolchain/arm64-android:v0.8`) | https://github.com/snapdragon-toolchain/docker | 빌드 컨테이너 (내부 Android NDK Apache-2.0 및 Qualcomm Hexagon SDK 라이선스 적용) | `.github/workflows/build-android-apk.yml` (`llama.cpp` Hexagon NPU 크로스 컴파일 환경) |
| RisuAI | https://github.com/kwaroran/RisuAI | GPL-3.0 | `.github/workflows/build-android-apk.yml`, `scripts/patch-risuai-for-kora.mjs`, `public/kora-risu-bridge.js` (CI에서 클론·패치·빌드 후 APK `/risu/` 내장 및 `risu-bundle.zip` OTA 배포) |
| MinGW-w64 (`gcc-mingw-w64-x86-64`, `gcc-mingw-w64-i686`) | https://github.com/mingw-w64/mingw-w64 | ZPL-2.1 / Public Domain (+ GCC Runtime Library Exception 3.1) | `.github/workflows/build-android-apk.yml` (`scripts/kora-ime-bridge/kora_ime_bridge.c`를 `kora_ime_bridge64.exe` / `kora_ime_bridge.exe`로 크로스 컴파일) |
| pnpm & GitHub Actions (`actions/checkout`, `actions/setup-node`, `actions/setup-java`, `actions/upload-artifact`) | https://github.com/pnpm/pnpm / https://github.com/actions | MIT | `.github/workflows/build-android-apk.yml` (CI 빌드 자동화 전용, 앱 미포함) |

### 4. 공개 데이터 에셋, 외부 브릿지·패치 및 참조 연동 (`public/`, `scripts/`, `src/`)

| 프로젝트 / 데이터셋명 | 공식 저장소 / 출처 URL | 라이선스 종류 | 사용 위치 및 비고 |
| --- | --- | --- | --- |
| `mengod-hf/danbooru-tags-kr` (한국어 Danbooru 태그 사전) | https://huggingface.co/datasets/mengod-hf/danbooru-tags-kr | CC BY-SA 4.0 (`LICENSE` 파일 기준, README 메타데이터 MIT 병기) | `public/tags/danbooru-tags-kr-2026-11-10.csv` (152,801행 전체), `public/tags/betterwaifu_tags_kr.csv` 한국어 설명 컬럼(7,734행 병합), `src/data/koreanTagCsv.ts` |
| ↳ `nyantong` (초기 한국어 번역 기여) | https://github.com/nyantong | 원저작자 수정·재배포 허가 (`danbooru-tags-kr` 고지 승계) | `public/tags/*.csv` 상위 출처 |
| ↳ `PYU224/tagdb-updater` (원본 태그 CSV 프로젝트) | https://github.com/PYU224/tagdb-updater | MIT | `public/tags/*.csv` 상위 출처 |
| ↳ `boorutan/booru-japanese-tag` (일본어 번역 데이터) | https://github.com/boorutan/booru-japanese-tag | MIT | `public/tags/*.csv` 상위 출처 |
| ↳ `patvessel/danbooru-wiki-2606` (Danbooru 위키 아카이브) | https://huggingface.co/datasets/patvessel/danbooru-wiki-2606 | Danbooru 위키 기여자 (아카이브 표기 CC BY-SA 4.0) | `public/tags/*.csv` 상위 출처 |
| ↳ `supercatdoing/booru_artists_merged` (작가 참조 데이터) | https://huggingface.co/datasets/supercatdoing/booru_artists_merged | CC0 1.0 | `public/tags/*.csv` 상위 출처 |
| BetterWaifu 큐레이션 Danbooru 태그 목록 | https://betterwaifu.com/blog/danbooru-tags-ai | 별도 오픈소스 라이선스 미명시 (Danbooru 태그 통계 기반 목록 + 한국어 설명부 CC BY-SA 4.0 병합) | `public/tags/betterwaifu_tags_kr.csv` (9,212행), `src/data/koreanTagCsv.ts`, `src/utils/laylaTagDictionaryBridge.ts` |
| PocketRisu / RisuAI RPack 치환 테이블 (`rpack_map.bin`) | https://github.com/PocketRisu/PocketRisu / https://github.com/kwaroran/RisuAI | GPL-3.0 | `src/utils/risupCodec.ts` (`RPACK_DECODE_MAP` 256바이트 테이블 참조) |
| Layla SDK (`@layla-network/sdk`) 인터페이스 규격 | https://github.com/l3utterfly/layla-sdk | MIT | `src/utils/laylaBridgeBootstrap.ts`, `src/utils/laylaHostBridge.ts`, `src/utils/laylaMiniAppStore.ts`, `src/utils/laylaMiniAppDb.ts`, `src/utils/laylaTagDictionaryBridge.ts` (SDK 패키지 미포함, `window.layla` 호환 호스트 브릿지 자체 구현) |
| GameNative (선택 연동 외부 Android 앱) | https://github.com/utkarshdalal/GameNative | GPL-3.0 | `KoraOnDevicePlugin.java`, `src/components/RpgMakerPlayerView.tsx`, `src/components/CartridgeVaultModal.tsx` (APK 미포함, 사용자 별도 설치 후 Intent 실행 및 릴리스 URL 안내) |

### 5. 개발 보조용 에이전트 스킬 (`.agents/skills/` — 앱 빌드 미포함)

| 스킬 / 출처 | 라이선스 확인 현황 | 저장소 내 위치 |
| --- | --- | --- |
| `frontend-design` | Apache-2.0 (`LICENSE.txt` 동봉) | `.agents/skills/frontend-design/` |
| `ponytail` (`ponytail-*`) | MIT (`https://github.com/DietrichGebert/ponytail`) | `.agents/skills/ponytail*/` |
| `vercel-react-best-practices` | MIT (Vercel Engineering) | `.agents/skills/vercel-react-best-practices/` |
| 기타 워크스페이스 스킬 (`animate`, `animation-performance`, `design-taste-frontend`, `emil-design-eng`, `fix-layout-shift`, `graphify`, `impeccable`, `mobile-native`, `tailwind-capacitor`, `ui-ux-pro-max`) | 각 원저작자 조건 따름 (개발 보조 전용) | `.agents/skills/` |

### 6. 주요 라이선스 고지 문구 및 전문 링크

- **MIT License** (https://opensource.org/licenses/MIT): React, Vite, Tailwind CSS, Capacitor, Express, fflate, Anime.js, Motion, `llama.cpp`, `stable-diffusion.cpp`, Khronos `SPIRV-Headers`(수정 MIT), `Vulkan-Headers`(Apache-2.0 OR MIT), `PYU224/tagdb-updater`, `boorutan/booru-japanese-tag`, `@layla-network/sdk` 등 — 저작권 및 허가 고지 유지 조건으로 사용·수정·배포 허용, 무보증(AS IS).
- **Apache License 2.0** (https://www.apache.org/licenses/LICENSE-2.0): `@google/genai`, TypeScript, Playwright, AndroidX, LiteRT-LM, Guava `ListenableFuture`, Gradle/AGP, Kotlin, Google Services Plugin, Khronos `OpenCL-Headers` / `OpenCL-ICD-Loader` / `Vulkan-Headers`, `.agents/skills/frontend-design` — 저작권·출처 고지 및 수정 표시 조건으로 사용·수정·배포 허용, 무보증(AS IS).
- **BSD 2-Clause / ISC / EPL-1.0**: `dotenv`(https://opensource.org/licenses/BSD-2-Clause), `lucide-react`(https://opensource.org/licenses/ISC), `junit:junit`(https://www.eclipse.org/legal/epl-v10.html, 테스트 전용).
- **GNU General Public License v3.0 (GPL-3.0)** (공식 전문: https://www.gnu.org/licenses/gpl-3.0.txt / HTML: https://www.gnu.org/licenses/gpl-3.0.html):
  - **RisuAI (`kwaroran/RisuAI`)**: CI 빌드 시 클론·패치·빌드되어 배포되는 RisuAI 내장 번들(`/risu/` 및 OTA `risu-bundle.zip`)은 **GPL-3.0** 라이선스를 따르며, 적용되는 모든 수정·패치 및 브릿지 소스는 [scripts/patch-risuai-for-kora.mjs](./scripts/patch-risuai-for-kora.mjs) 및 [public/kora-risu-bridge.js](./public/kora-risu-bridge.js)에 공개되어 있습니다.
  - **PocketRisu / RisuAI RPack 테이블**: [src/utils/risupCodec.ts](./src/utils/risupCodec.ts) 참조 출처 고지.
  - **GameNative (`utkarshdalal/GameNative`)**: 본 APK에 번들링되지 않은 독립 외부 앱으로, 사용자 별도 설치 시에만 Intent 연동됩니다.
- **Creative Commons Attribution-ShareAlike 4.0 International (CC BY-SA 4.0)** (https://creativecommons.org/licenses/by-sa/4.0/legalcode.en): `public/tags/danbooru-tags-kr-2026-11-10.csv` 및 `public/tags/betterwaifu_tags_kr.csv`(한국어 설명·분류·키워드 컬럼)는 `mengod-hf/danbooru-tags-kr`(상위 출처: `nyantong`, `PYU224/tagdb-updater`, `boorutan/booru-japanese-tag`, `patvessel/danbooru-wiki-2606`, `supercatdoing/booru_artists_merged`)에 기반하며, `betterwaifu_tags_kr.csv`는 BetterWaifu 큐레이션 영문 태그 목록(9,212개)에 해당 한국어 설명을 병합한 파생 사전입니다.
- **Google ML Kit GenAI API & Qualcomm Snapdragon Toolchain**: ML Kit GenAI APIs는 [Google ML Kit GenAI API 추가 약관](https://developers.google.com/ml-kit/genai-terms)을, Snapdragon Toolchain 컨테이너(`ghcr.io/snapdragon-toolchain/arm64-android:v0.8`)는 포함된 각 SDK(Android NDK / Qualcomm Hexagon SDK)의 라이선스를 따릅니다.

</details>

> 전체 라이선스 고지 문서 바로가기: [THIRD_PARTY_LICENSES.md](./THIRD_PARTY_LICENSES.md)
