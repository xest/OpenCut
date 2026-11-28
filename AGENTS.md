# AGENTS.md

이 문서는 **Kremble Cut (MyOpenCut)** 저장소에서 작업하는 AI 에이전트와 개발자를 위한 프로젝트 구조, 핵심 도메인 규칙, 개발 및 검증 가이드입니다.

---

## 1. 프로젝트 개요 (Project Overview)

- **제품**: 서버 업로드 없이 100% 브라우저(클라이언트)에서 동작하는 FHD 30fps 웹 영상 편집기
- **지원 해상도** (`CANVAS_PRESETS` in `apps/web/src/editor/types.ts`):
  - `16:9`: `1920×1080` (FHD 가로)
  - `9:16`: `1080×1920` (FHD 숏폼)
- **기술 스택**:
  - React 19, TanStack Start / Router, Vite 8, Tailwind CSS v4, `@base-ui/react`
  - WebCodecs (`VideoEncoder` / `AudioEncoder`) + `mp4-muxer`
  - Web Audio API (`OfflineAudioContext`)
  - File System Access API (`showDirectoryPicker`, `showSaveFilePicker`, `showOpenFilePicker`) + IndexedDB

---

## 2. 주요 명령어 및 검증 (Commands & Verification)

모든 명령어는 저장소 루트에서 실행합니다.

- **의존성 설치**:
  ```bash
  npm --prefix apps/web install
  ```
- **로컬 개발 서버** (`http://localhost:5173/editor`):
  ```bash
  npm --prefix apps/web run dev
  ```
- **단위 테스트 (Vitest)**:
  ```bash
  npm --prefix apps/web test
  ```
- **타입 검사 (TypeScript)**:
  ```bash
  apps/web/node_modules/.bin/tsc -p apps/web/tsconfig.json --noEmit
  ```
- **프로덕션 빌드**:
  ```bash
  npm --prefix apps/web run build
  ```

> **필수 검증 규칙**: 코드 수정 후에는 반드시 **타입 검사(`tsc --noEmit`)**와 **단위 테스트(`npm --prefix apps/web test`)**를 모두 실행해 오류 0건 및 전체 테스트 통과를 확인하세요.

---

## 3. 디렉터리 및 아키텍처 구조 (Directory & Module Structure)

- **`apps/web/src/routes/editor.tsx`**
  - 메인 에디터 라우트 및 상태 오케스트레이션
  - 프로젝트 생성/저장/불러오기, 미리보기 캔버스 및 세이프존 오버레이, 인스펙터(단일 선택·다중 선택 일괄 수정), 프리미어 프로 호환 단축키, FHD 내보내기 차단 모달 다이얼로그
- **`apps/web/src/components/editor/`**
  - `Timeline.tsx`: 멀티 레이어 캡션·비디오·배경음악 타임라인, 마키 다중 선택, 자석 스냅, 텍스트 클립 좌/우 경계 핸들 더블클릭(현재 영상 클립 경계 맞춤), 트랙 잠금/숨김/음소거, 스테레오 dB 미터
  - `PerCharColorEditor.tsx`: 글자/구간별 부분 색상 지정 에디터
  - `ThumbnailDialog.tsx`: 현재 프레임 썸네일 생성기 (그레이스케일 기본 ON, 배경 딤 기본 ON/30%, 대체 텍스트 오버레이, 세이프존 가이드)
  - `VisualGuideOverlay.tsx`: 인터랙티브 온보딩/기능 가이드 오버레이
- **`apps/web/src/editor/`**
  - `types.ts`: 핵심 도메인 타입(`VideoClip`, `TextClip`, `MusicClip`, `ThumbnailOptions`, `VideoMask`, `SelectionTarget`) 및 상수(`DEFAULT_FPS = 30`, `DEFAULT_TRANSITION_DURATION = 2`, `CANVAS_PRESETS`)
  - `render.ts`: 프리뷰·MP4 내보내기·썸네일이 공유하는 순수 Canvas 2D 렌더링 엔진 (`renderFrame`, `renderThumbnailFrame`, `drawTextClip`, `formatStopwatchTime`, `drawVideoMasks`, `drawSafeZoneGuide`, `getSafeZoneRect`, `getNaverSafeZoneRect`)
  - `timelineOps.ts` & `timelineOps.test.ts`: 영상-캡션 연동 좌/우 트림(`trimClipLeftLinked`, `trimClipRightLinked`), 분할(`splitClipAtTime`, `splitTextClipAtTime`), 공백 제거(`removeGapsLinked`), 음악 페이드 게인 계산(`computeMusicGainAtTime`) 등 순수 타임라인 연산 및 Vitest 단위 테스트
  - `exporter.ts`: `exportFhdMp4` — WebCodecs + `mp4-muxer` 기반 FHD MP4 내보내기 (`POOL_SIZE = 4` 병렬 `<video>` lookahead 디코더 풀, `OfflineAudioContext` 오디오 믹싱, 클린 플레이트 스냅샷 캡처)
  - `projectStorage.ts`: `.json` 프로젝트 직렬화/역직렬화(`serializeProject`, `parseProjectJson`), 작업 폴더(`FileSystemDirectoryHandle`) 연동, `saveProjectWithHandle`, IndexedDB 자동 저장
  - `audioDsp.ts`, `aiMusicRemoval.ts`, `useMusicPlayer.ts`: 오디오 DSP, 온디바이스 ONNX(`Kim_Vocal_2`) 분리, 배경 음악 재생 훅
- **`apps/web/src/components/ui/`**
  - `@base-ui/react` 기반 공통 UI 컴포넌트 (`Dialog`, `Slider`, `Button`, `Checkbox`, `Progress` 등)

---

## 4. 핵심 도메인 규칙 및 컨벤션 (Domain Rules & Conventions)

### 1) 프리뷰-내보내기-썸네일 렌더링 일관성
- 화면에 그려지는 비디오 스케일/패닝, 마스크(블러/클린 플레이트), 캡션, 전체화면 텍스트 트랜지션, 타이머 초시계는 모두 `apps/web/src/editor/render.ts`의 순수 함수를 통해 렌더링하여 실시간 프리뷰, 썸네일 생성, FHD MP4 내보내기 결과가 1:1로 일치해야 합니다.

### 2) 텍스트 클립 종류 (`TextClip`)
- **일반 캡션** (`isDynamic`/`isTimer` 미설정): 타임라인 캡션 트랙의 일반 자막 클립.
- **전체화면 텍스트 (`isDynamic: true`)**:
  - 기본값: 글자 크기 `50` (`strokeWidth: 5`), 가로 정렬 `'left'`, 트랜지션 `'shrink'`, 유지 시간 `DEFAULT_TRANSITION_DURATION` (`2`초), 시작 위치 `'center'` → 마지막 위치 `'top-left'`, 종료 후 `'stay'`.
- **타이머 초시계 (`isTimer: true`)**:
  - 클립 시작 위치(`timelineStart`)부터 `00:00.00`(`MM:SS.CC`) 형식으로 카운트업되며, `clip.text` 내 `'00:00.00'` 토큰을 경과 시간으로 치환해 렌더링합니다 (`'00:00.00초'`, `'TIME 00:00.00'` 등 앞뒤 텍스트 조합 지원).
  - 숫자(`0`~`9`)는 `'8'` 폭 기준 고정폭(Tabular numerals)으로 그려 프레임 전환 시 흔들림을 방지합니다.

### 3) 세이프존 가이드 (Safe Zone & Naver Safe Zone)
- **기본 세이프존 (시안 점선)**: `16:9`는 상하좌우 8% 여백, `9:16`은 좌 8% · 우 14% · 상 12% · 하 20% 여백 (`getSafeZoneRect`).
- **네이버 세이프존 (녹색 점선)**: 화면 정중앙을 기준으로 기존 세이프존을 벗어나지 않는 최대 정사각형 영역 (`getNaverSafeZoneRect`).
- `showSafeZone`이 켜진 경우 에디터 미리보기 오버레이와 `drawSafeZoneGuide` 모두에서 두 가이드를 함께 표시합니다.

### 4) 타임라인 & 편집 동작 규칙
- **영상 클립 자동 선택**: 재생 여부와 관계없이 현재 선택(`selection`)이 영상 클립(`kind === 'video'`)인 상태에서 플레이헤드가 이동해 `activeVideoClip`이 바뀌면 해당 영상 클립을 자동 선택합니다. 영상 외 클립(텍스트·음악) 또는 미선택 상태에서는 선택을 변경하지 않습니다.
- **텍스트 클립 경계 더블클릭 맞춤**: 타임라인의 텍스트 클립 왼쪽/오른쪽 드래그 핸들을 더블클릭하면 현재 영상 클립의 왼쪽/오른쪽 경계에 맞춰 길이를 조절합니다.
- **줌 제어**: 타임라인 상단 `-`/`+`/슬라이더/단축키(`=`, `-`, `\`)로 제어하며, 마우스 휠은 가로 스크롤에만 사용합니다 (`Ctrl`/`Alt + 휠` 확대·축소 없음).

### 5) 썸네일 및 내보내기 UX
- **현재 프레임 썸네일 (`ThumbnailDialog.tsx`)**: 기본값은 **배경 딤(Dim) ON / 30%** + **그레이스케일(흑백) ON**이며, 두 옵션을 독립적으로 조합할 수 있습니다. `localStorage` 키 변경이 필요한 기본값 개편 시 버전(`THUMB_PREFS_KEY`)을 올립니다.
- **FHD 내보내기 (`editor.tsx`)**: 내보내기 시작 시 모달 `<Dialog>`로 진행률을 표시하며, 진행 중은 물론 완료·취소·오류 후 다이얼로그를 닫기 전까지 포인터 입력 및 전역 키보드 단축키 편집을 차단합니다.

### 6) 파일명 및 Undo/Redo 히스토리
- **프로젝트 및 출력 파일명**: 사용자가 지정한 이름에 별도 접미사(`.kremble`)를 붙이지 않고 `<이름>.json`, `<이름>.mp4`, `<이름>_thumbnail.png` 형식으로 저장합니다 (`projectBaseName` 파싱 시 기존 `.kremble.json` 파일 하위 호환 유지).
- **Undo / Redo**: `videoClips`, `textClips`, `musicClip`을 변경하는 모든 사용자 액션 전에는 `pushHistory()`(타임라인 드래그 시 `onBeginDrag`)를 호출해 `Ctrl+Z` / `Ctrl+Shift+Z` 실행 취소·다시 실행을 보장합니다.
