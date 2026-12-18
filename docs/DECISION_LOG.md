# RONA-AI 핵심 수정 이력 및 기술 결정 기록

대화 기록을 정리한 뒤에도 주요 변경 이유, 실기기에서 확인된 원인, 의도적으로 제외하거나 유지한 제약을 빠르게 파악할 수 있도록 핵심 결정만 요약한 문서입니다.

---

## 1. 모듈형 셸 구조와 OTA 배포

- **경량 셸과 SHA256 락파일 분리 (`9f185cc`, `a87b89d`, `d17c4ae`)**
  - 네이티브 엔진, Android AAR, 핵심 TypeScript 패키지를 본체에서 분리하고 `rona-artifacts.lock.json`의 SHA256 검증으로 동기화합니다.
  - 기존 내장 폴백 화면을 제거하고 앱 관리자에서 모듈 업데이트를 일원화했습니다.
- **독립 모듈 OTA 규격 (`79f2f49`, `d17c4ae`)**
  - 모든 독립 기능 모듈은 `Yun9409/rona-mod-*` 개별 저장소에서 관리하며, `window.rona` 호스트 브릿지만 사용합니다.
  - 릴리스 태그에 구버전 `.zip`이 함께 남아 있으면 OTA 매칭 시 구버전이 설치되는 버그가 발생했으므로, 각 태그에는 해당 버전의 단일 `.zip` 자산만 올리고 `release/`는 Git 추적에서 제외합니다.
  - 로컬 설치본은 앱 전용 보관함(`rona_vault/modules/{moduleId}/{version}/`)에 버전별로 유지해 롤백할 수 있습니다.

---

## 2. 온디바이스 이미지 생성 엔진 (OpenCL / Hexagon NPU)

- **OpenCL 커널 프리징 및 `ErrorDeviceLost` 대응 (`50fac56`, `4428c85`)**
  - `fused_qknorm_rope.cl`의 확장 프라그마와 서브그룹 속성은 `#ifdef`로 감싸고, `GGML_OPENCL_FUSED_QKV=1` 옵트인으로만 활성화합니다. 기본 활성화 시 Adreno OpenCL에서 커널 컴파일 실패나 프리징이 발생합니다.
  - 커널 빌드 실패가 치명적 종료로 이어지지 않도록 비치명 폴백을 유지하고, stderr·종료 코드 노출 및 정체 감시 타이머를 둡니다.
- **TE 캐시·스레드 제한·1536px 타일 급락 방지 (`6a42318`, `0558cb1`, `928aa3a`)**
  - 동일 프롬프트·다른 시드 재생성 시 텍스트 인코딩을 재사용하도록 `--conditioning-cache-size`를 `2`로 유지합니다.
  - OpenCL 모드에서 CPU 스레드를 성능 코어 수(최대 6)로 제한해 UI·WebView 및 OpenCL 드라이버와의 코어 경합을 막습니다.
  - 1536px 부근에서 8타일 분기 급락이 생기지 않도록 타일 크기와 VAE 상주 설정을 조정했습니다.
- **디스크 오프로드 시 호스트 가중치 상한 보정 (`ce98fea2` 계열)**
  - `--params-backend all=disk` 사용 시 선택된 모델 구성 요소 중 최대 단일 파일 크기(`maxComponentWeightBytes`)를 기준으로 메모리 상한을 계산해 대형 텍스트 인코더 로드 오류를 막습니다.
- **Hexagon NPU(HTP0) 및 폴백 진단 (`ee9710a`, `fe945a0`, `19a8e2a`)**
  - `rona-engine-sdcpp`의 `ggml-hex` Android `sphal` `libcdsprpc.so` 패치는 HTP0 실행에 필수이므로 반드시 유지합니다.
  - NPU 폴백 사유 분석 시 OpenCL 부가 로그보다 `libcdsprpc`/`ggml-hex` 오류를 우선 표시합니다.
- **INT8 `.safetensors` 온디바이스 GGUF 변환 미지원 결정 (`e6f2d52`)**
  - 업스트림 `stable-diffusion.cpp`는 `<module>.comfy_quant` 메타데이터와 회전 가중치를 보존하지 못하며 대응 커널도 없어, 온디바이스 변환 로직을 억지로 추가하지 않고 모델 허브에 INT8 경고 배너를 띄우는 방향으로 확정했습니다.

---

## 3. PC GPU 서버 모드 연동

- **이미지 생성 LoRA 전달 규격 (`6d78fee`, `ea101f2`)**
  - 번들 `sd-server`의 `/sdapi/v1/txt2img`·`/sdapi/v1/img2img`는 프롬프트 문자열 안의 `<lora:...>` 파싱이 비활성화되어 있습니다.
  - 따라서 프롬프트 치환 대신 구조화된 `lora: [{ path, multiplier, is_high_noise }]` 필드로 전달해야 하며, `flow_shift`·`distilled_guidance`와 경고 토스트도 함께 전달합니다.
- **LLM 요청 안전화 및 컨텍스트 동기화 (`dbf5224`, `2e30717`, `1267aca`)**
  - 서버 모드 채팅 요청에서 `repeat_last_n` 같은 음수 센티넬 값이 그대로 나가지 않도록 필터링합니다.
  - RAG와 일반 채팅 요청이 PC 서버의 실제 `ctx_size`와 어긋나지 않도록 동기화했고, 폰에서 PC 이미지·LLM 엔진 설정을 원격 조회·저장할 수 있게 연동했습니다.

---

## 4. 백그라운드 유지, 메모리 누수, 미디어 플레이어

- **탭 전환·화면 이탈 시 작업 무중단 (`6f43cca`, `e6f2d52`)**
  - `images.generate`를 브릿지 인스턴스 로컬 컨트롤러에서 호스트 전역 매니저로 분리했습니다. 화면 언마운트(`dispose`) 시에는 구독만 해제하고, 명시적 취소 요청일 때만 생성을 중단합니다.
  - 포그라운드 KeepAlive 락을 유지하고, 시스템 메모리 정리(`onTrimMemory`) 시 실행 중인 엔진이 강제 정리되지 않도록 보호합니다.
- **메모리 누수 및 UI 정체 해소 (`c3bb74a`, `f99c614`, `9a65699`, `3de7858`)**
  - 갤러리 메타데이터와 썸네일을 분리하고 base64 상태를 제거해 WebView 메모리 급증을 차단했습니다.
  - 500ms 경과 타이머와 진행률 상태를 독립 컴포넌트로 격리해 생성 중 전체 화면 리렌더와 블러 부하를 줄였습니다.
  - 유휴 `sd-server` 정리, 풀 크기 제한, 해상도 입력 blur 커밋, ANR 방지 가드를 적용했고, 실시간 SD 로그 뷰어와 `sd_last_run.log` 영구 저장을 추가했습니다.
- **미디어 플레이어 안정화 (`82f725e`, `a23974a`, `ba808c7`)**
  - `LibVLC` 옵션 전달 시 불변 리스트가 아닌 가변 리스트(`ArrayList`)를 넘겨야 크래시가 나지 않습니다.
  - 화면 회전·포그라운드 서비스 전환 시 플레이어 상태와 MTP 보관함 폴더 ID가 유실되지 않도록 보강했습니다.

---

## 5. 온디바이스 LLM, 임베딩, 모델 허브

- **EmbeddingGemma 2 정밀도 제약 (`a87b89d`)**
  - `rona-engine-litertlm` 기반 EmbeddingGemma 2는 `bfloat16` 또는 `float32`만 사용하며 `float16`은 금지합니다.
- **로컬 `llama.cpp` 확장 및 보관함 격리 (`e628f7c`, `9a68fc9`, `19987c0`)**
  - LLM 모델 파일은 앱 전용 `rona_vault`에 격리하고, 모델 허브에서 다운로드·LoRA 베이스 모델 태그·모델별 독립 설정·삭제 동작을 통합 관리합니다.
  - N-gram, 스레드 분리, 3종 드래프트 모델(`-md`), 안전 인자 검증을 적용했습니다.

---

## 6. 빌드·CI에서 확인된 재발 방지 사항

- **자바 컴파일 사전 검증**: `android/**/*.java` 수정 시 커밋 전 `android\gradlew.bat :app:compileDebugJavaWithJavac --console=plain --no-daemon`으로 람다 effectively final 위반, 중복 메서드, 누락 import를 미리 확인합니다.
- **인라인 C++ 패치 네임스페이스 대조 (`a8b36ec`)**: `stable-diffusion.cpp` 패치 시 `ModelManager` 등 전역 심볼에 임의 네임스페이스를 붙이지 않고 대상 파일 선언과 직접 대조합니다.
- **ELF64 16KB 정렬 검증 (`94374bf`)**: GNU `readelf -l`은 64비트에서 `LOAD` 행을 두 줄로 줄바꿈하므로 `awk` 파싱이 오동작합니다. 반드시 `readelf -lW` 또는 바이너리 `PT_LOAD.p_align` 직접 검사로 확인합니다.
- **스킬 구성 정비 (`ec5b252`)**: 미사용·중복 워크스페이스 스킬 10개와 미사용 전역 NVIDIA 스킬 6개를 제거하고, 프로젝트 스택에 직접 맞는 `litert-lm`, `ml-kit-genai-prompt-api`, `android-jni-security`, `safe-area-handling`, `capacitor-keyboard`, `vite` 6종을 보안 검증 후 추가했습니다.
