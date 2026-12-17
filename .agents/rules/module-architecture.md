# RONA 독립 모듈 개발 및 OTA 배포 영구 규칙

1. **향후 RONA에 새로 추가되는 모든 독립 기능·도구 모듈은 본체 `src/`에 직접 코드를 넣지 말고, 반드시 `Yun9409/RONA-SDK`의 `template/` 규격으로 모듈별 개별 GitHub 저장소(`Yun9409/rona-mod-<name>`)를 개설해 개발·`.zip` Release 배포하며, 배포 후 반드시 `Yun9409/RONA-SDK`의 `ota-modules.json` OTA 목록을 갱신해야 한다.**
2. **기존 `언어 복구`, `게임`, `Lana` UI 수정 역시 본체가 아닌 각 개별 저장소(`../rona-mod-*`)에서만 수행하고 GitHub Release OTA로 배포한다.**
3. 모든 모듈은 본체(`src/**`) 코드를 직접 import하지 않고 오직 `window.rona` 호스트 브릿지(`window.rona.bridgeVersion`)만 사용해야 하며, 본체의 기존 내장 화면(`LocaleEmulatorView.tsx`, `RpgMakerPlayerView.tsx`, `SdStudioView.tsx`)은 모듈 미설치/비활성화/로드 실패 시 즉시 복귀하는 폴백(Fallback) 안전장치로 항상 유지한다.
4. 시크릿/환경 인증의 GitHub 토큰은 메모리 환경 변수·임시 HTTP 헤더·Git Credential Manager로만 사용하고, `.git/config` remote URL이나 소스 코드·문서·로그에 절대 기록하지 않는다.
