---
trigger: always_on
description: KORA 프로젝트 작업 원칙 (최소 범위 수정, 사전 계획 요약, 간결한 결과 보고)
---

# 작업 원칙

1. 요청한 버그 수정이나 기능 구현과 직접 관련 없는 기존 파일·코드는 절대 수정하거나 임의로 리팩토링하지 마라.
2. 기존 기능의 동작이나 구조를 유지하면서 최소한의 범위(minimal diff)로만 수정하라.
3. 코드를 수정하기 전, 원인이 되는 파일과 수정 계획을 2~3줄로 먼저 요약하고 진행하라.
4. 변경이 끝나면 수정한 파일 목록과 변경 요약만 간결하게 보고하라.
5. 사용자가 특별히 요청하지 않는 한 로컬 전체 APK 빌드(`assembleDebug`/`assembleRelease`)는 생략하되, **`android/**/*.java`를 수정한 경우**에는 반드시 커밋·푸시 전 경량 자바 컴파일 검증(`android\gradlew.bat :app:compileDebugJavaWithJavac --console=plain --no-daemon`)만 실행해 0 error를 확인할 것.
6. 신규 기능·라이브러리 추가 시 기존 툴체인(Kotlin, Compose, Gradle, SDK 등)이나 의존성 버전과 충돌하더라도 기능을 임의로 제외하거나 스텁 처리하지 마라. 먼저 프로젝트의 툴체인·의존성 버전을 호환되는 최신 버전으로 상향하고 기존 임시 우회 옵션을 정리한 뒤 구현하라. 단, 버전 상향으로 인해 기존 모듈 빌드가 해결 불가능하게 깨지는 경우에만 변경을 원복하고 구체적인 충돌 원인을 보고하라.
7. 한 번 발생한 GitHub Actions 빌드 오류는 원인을 이 규칙에 누적 기록하고, 이후 관련 코드 수정 및 커밋·푸시 전 반드시 사전 점검하여 동일한 빌드 오류가 재발하지 않도록 한다.
   - **Java 람다 effectively final 위반 (`KoraOnDevicePlugin.java`)**: `IO_EXECUTOR.execute(() -> ...)` 등 람다 내부에서 참조하는 지역 변수는 재할당(`if (...) x = ...;`)하지 말고 `final` 단일 초기화(삼항 연산자 등)로 작성할 것.
   - **Java 중복 메서드 선언**: 네이티브 플러그인 파일 수정 시 동일 이름·시그니처의 헬퍼 메서드가 이미 존재하는지 반드시 확인 후 추가할 것.
   - **Java 미임포트 클래스 사용 (`KoraOnDevicePlugin.java`)**: `HashMap` 등 표준/외부 클래스를 새로 사용할 때 파일 상단 `import` 존재 여부를 반드시 확인하고, 누락 시 `import`를 추가할 것.
   - **Java 수정 시 경량 컴파일 사전 검증 필수**: 최근 반복된 CI 빌드 실패(중복 메서드, 람다 effectively final, 미임포트 클래스)의 공통 원인이 자바 컴파일 미검증이므로, `android/**/*.java` 수정 후에는 반드시 `:app:compileDebugJavaWithJavac` 통과(0 errors)를 확인한 뒤 커밋·푸시할 것.
   - **인라인 C++ 패치 네임스페이스 미대조 (`build-android-apk.yml` / `stable-diffusion.cpp`)**: 워크플로우 내 C++ 소스 패치 작성 시 `ModelManager` 등 전역 심볼에 임의로 하위 네임스페이스(`models::` 등)를 붙이지 말고, 반드시 대상 `.cpp`/`.h`의 실제 선언 네임스페이스 및 동일 파일 내 기존 사용 구문(예: `ModelManager::ResidencyMode::Disk`)과 1:1 대조한 뒤 커밋할 것.
   - **ELF64 16KB 정렬 검증 시 `readelf -l` 줄바꿈 파싱 금지 (`build-android-apk.yml`)**: 64비트 ELF에서 GNU `readelf -l`(`-W` 미사용)은 `LOAD` 프로그램 헤더를 두 줄로 줄바꿈해 첫 줄 `$NF`에 `Align` 대신 `PhysAddr`(`0x0000000000000000`)가 출력되므로 `awk '/LOAD/{print $NF}'`로 검증하면 무조건 실패한다. 16KB(`0x4000`) 정렬 검증은 반드시 `readelf -lW` 또는 ELF64 `PT_LOAD.p_align` 바이너리 직접 검사로 수행할 것.

## 변경 범위 및 빌드 최소화 규칙
- 명시적으로 변경을 요청하지 않은 파일, 모듈, 네이티브 엔진, 워크플로우 단계는 절대 수정·삭제·리팩토링하지 않는다.
- 빌드 및 CI 실행 시 변경되지 않은 컴포넌트(예: `llama.cpp`, `stable-diffusion.cpp`, Wine IME, 타 모듈 등)는 재컴파일·재빌드하지 않고 캐시 또는 조건부 스킵(`if` / `paths-filter`)으로 건너뛴다.
- 수정 범위가 다른 영역에 영향을 줄 가능성이 있으면 먼저 확인을 요청하고, 임의로 변경하지 않는다.
