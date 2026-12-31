# Htools 개발 기록

최신 날짜를 위에 적는다. 정리(커밋) 시 해당 일자의 내용을 요약해 커밋 메시지로 쓴다.

## 2026-12-31
- [x] VSsh에서 "원격 프로그램의 마우스 사용 허용"을 꺼도 휠은 마우스를 요청한 프로그램(Claude Code, tmux, vim 등)에 전달하도록 변경. 드래그 복사는 그대로 유지하고, 마우스를 요청하지 않은 프로그램에서는 기존 휠 동작을 유지
- [x] 검증 전에 Git 트리 ID를 기록하고, `htools-release`가 커밋 전과 푸시 직전에 대조하도록 변경. 배포 재시도에도 기존 ID를 사용
- [x] 문서만 수정했을 때의 검증 범위와 즉시 배포 시 전체 검증을 한 번 실행하는 절차를 문서화
- [x] `CLAUDE.md`가 `COMMON.md`를 import하도록 변경. 이전에는 Claude 세션에 공통 지침이 자동으로 로드되지 않음
- [x] Claude에도 `htools-release` 에이전트를 추가(haiku, Bash만 사용)
- [x] `scripts/release.sh` 보완: 이미 커밋한 HEAD 배포와 재시도 지원, 실패 로그 경로 출력, 커밋 대상에 없는 변경이 있으면 중단
- [x] Codex에 `htools-release` 에이전트를 추가. 검증된 변경의 커밋·푸시·운영 배포를 한 명령으로 실행하고 상태를 한 줄로 반환
- [x] Codex와 Claude의 공통 지침을 줄이고, 개발 규칙·검증 경로·운영 절차를 작업에 따라 읽도록 분리
- [x] 변경 범위별 검증 명령을 문서화하고 Htools의 Caveman 시작 모드를 수동으로 설정
- [x] 빌드에서 HTML과 서비스 워커의 정적 자산 버전을 함께 생성하고, 서버 E2E에서 두 URL이 일치하는지 검사
- [x] 수정 전 파일을 `.tmp/harness-backup-2026-12-31.bbbqSk/`에 복사하고 체크섬 검증. 백업은 Git과 Docker 빌드 대상에서 제외
- [x] 타입 검사, 전체 테스트 35건, Chrome 한글 입력 테스트 18건 통과. 동일 소스로 두 번 빌드한 HTML과 서비스 워커의 체크섬 일치
- [x] 임시 서버와 Chrome으로 서비스 워커 활성화 및 오프라인에서 홈과 버전 자산 4개가 응답하는지 확인

## 2026-12-30
- [x] `/project/vsHoon/htools`를 독립 저장소로 분리 (기준 커밋 vsHoon `4778a22`)
  - `htools/`의 추적 파일을 저장소 루트로 복사. 로컬 메모·볼트(`blob/`)는 복사하지 않음
  - 블랙노트 빌드에 필요한 `extensions/vshoon-vsmm`의 이미지 모듈을 `shared/vsmm/`으로 복사
  - 빌드 스크립트의 `.core`·`extensions/` 참조를 제거하고 `esbuild`, BlockNote, React 등을 `devDependencies`로 추가
  - 하위 의존성이 새 버전으로 풀리며 `@tiptap/core`가 중복 설치되어, 기존 버전으로 `overrides` 고정
  - `npm run build`, `.gitignore`, `.gitattributes` 추가
- [x] `CLAUDE.md`에 구조, 명령, 주의사항, 배포 절차 보완
- [x] 검증: `npm test` 35건, `npm run test:ime` 18건 통과. 임시 blob으로 서버를 기동해 화면과 정적 파일 응답 확인
- [x] 일반적인 구조로 리팩터링하고 전체를 TypeScript로 전환
  - `src/{server,agent,shared,client}`, `public/`, `tests/{server,agent,client,browser}`, `dist/`(빌드 결과)로 재배치
  - 한 파일이던 화면 코드를 기능별 모듈로 분리. 서버는 `routes/`와 기능 폴더로 분리
  - 서버와 로컬 모듈에 중복되던 DB·SSH 코드를 `src/shared/`로 통합
  - 빌드를 `tsc`(서버)와 `scripts/build.mjs`(화면, 로컬 모듈)로 정리. Docker 이미지는 2단계 빌드로 변경
  - `strictNullChecks`는 꺼 둠. 켜면 null 처리 로직을 고쳐야 해서 동작이 바뀔 수 있음
- [x] vsHoon 연동 코드 제거
  - 화면: 임베드 모드, 테마·로컬 브리지 메시지 수신, 임베드 전용 레이아웃 버튼, 설정의 "연동 토큰"·"세션 가져오기" 카드 제거
  - 이름 표시를 "Htools"로 변경. 로고 그림은 그대로 두고 파일 이름만 `htools-logo`로 변경
  - 서버: `X-Htools-Token` 인증, 로컬 주소의 무인증 메모 접근, `/api/auth/sync-token`, `/api/vssh/import`, `/api/vsmm/sync/manifest`, `PUT /api/vsmm/meta`, 모든 출처를 허용하던 CORS 제거. 메모 API는 로그인한 세션만 사용 가능
  - 설정 `allowFrameAncestors`(`HTOOLS_FRAME_ANCESTORS`), `allowLocalVsmmSyncWithoutToken` 제거. 다른 사이트의 iframe에 넣을 수 없음(`frame-ancestors 'self'`)
  - 유지: 메모 파일 형식, 로컬 모듈 설정 폴더 `~/.vshoon`(기존 설치의 토큰 보관). 기존 `vault-secrets.enc`는 읽지 않고 남겨 둠
  - 배포하면 vsHoon의 메모 동기화와 Htools 화면 표시는 동작하지 않음
- [x] `@types/react`, `@types/react-dom` 버전 표기를 `overrides`와 같게 수정. 다르면 이미지의 npm 10에서 `npm ci`가 실패함
- [x] 검증: 타입 검사, `npm test` 35건, `npm run test:ime` 18건 통과. 변경 전후 화면을 브라우저로 비교해 승인된 변경 외 차이 없음. Docker 이미지 빌드와 임시 컨테이너 기동 확인
- [x] 운영 배포: 이미지 `sha256:5b662a3f4785`. 상태 검사와 정적 파일 응답 확인. 직전 운영 이미지는 로컬 태그 `rollback-20261230-7`로 보관
- [x] 지침을 `COMMON.md`로 모으고 `CLAUDE.md`와 `AGENTS.md`가 이를 참조하도록 분리
- 미확인: 실제 DB 서버 접속(모의 응답으로 확인), 템플릿 변환기 방향 전환과 CSV 내보내기의 브라우저 동작

## 분리 이전 이력 (vsHoon)

htools 폴더의 커밋:

- 2026-12-30 `33b12aa` 메모 알림과 즐겨찾기 순서 변경 추가
- 2026-12-30 `9e51b08` 터미널에서 드래그 복사가 항상 동작하도록 수정
- 2026-12-29 `57e9524` 터미널 한글 입력 표시와 Shift+Enter 순서 수정
- 2026-12-29 `a034b4e` 터미널에 Ghostty Web과 한글 조합 표시 및 Shift+Enter 줄바꿈 적용
- 2026-12-28 `9a59a17` VSMM 이미지 첨부 및 편집 추가
- 2026-12-23 `20d9736` 크로스플랫폼 PWA 서버·클라이언트 및 로컬 에이전트 추가

아래는 vsHoon `Development.md` 32번 항목의 원문이다. 경로와 명령은 당시 vsHoon 저장소 기준이다.

- vsmm, vssh, dbconn을 활용하여  PWA 기능을 활용한 웹,모바일,PC x플랫폼 툴 기능 개발(이하 Htools라고 호칭)
- vshoon에서는 Htools라는 명의 확장 프로그램 개발
  Htools 접근 시 사이드패널, 하단패널 숨김, 메인 페이지 하나만표시되며 해당 메인페이지에서 이번에 개발된 Htools화면이 꽉차게 출력, 상단 탭도 감춤
- Htools은 node 기반으로 서버에서 서비스, DB는 별도로 사용하지않음
- blob는 설정 파일에서 지정하게함
- port는 3080을 사용
- vssh, dbconn의 접송정보는 암호화하여 파일로 저장, 접속 시 복호화하여 목록 표시
- vsmm 의 메모는 blob에 저장 및 vshoon에서사용하는 vsmm과 연동 기능 개발
- vshoon에서사용하는 vsmm에서 저장 시 서버에 저장
- vshoon에서사용하는 vsmm 파일을 다른 곳에서 수정할수있어 우클릭메뉴에 새로 읽어오기 기능 추가
- [x] `htools/` Node.js 기반 크로스플랫폼 PWA 서버·클라이언트 개발 (`port: 3080`, DB 미사용, `htools.config.json`의 `blobDir` 지정, `manifest.webmanifest`·`sw.js`·모바일 하단 탭·SSH 모바일 보조 키바·`@xterm/xterm` 로컬 서빙)
- [x] VSsh·DBConn 접속정보 `scrypt + AES-256-GCM` 암호화 파일 저장(`vssh-sessions.enc`, `dbconn-profiles.enc`) 및 마스터 암호 접속 시 메모리 복호화·목록 표시·실시간 SSH/SFTP·MySQL/MariaDB/PostgreSQL/Oracle SQL 실행 지원
- [x] VSMM 메모 Blob 저장(`blobDir/vsmm`, vs Hoon VSMM `.vsmm`/`.vsmm.md`/`.txt`/`.vsmm-meta.json` 100% 호환) 및 REST 동기화 API(`/api/vsmm/*`) 구현
- [x] `extensions/vshoon-htools` 내장 확장 및 `VSH-0017` 확장 — 활동 표시줄 Htools 접근 시 좌/우 사이드바·하단 패널·상단 편집기 탭 막대를 모두 숨기고 메인 페이지에 Htools 화면을 여백 없이 꽉 차게 표시 (`VSH-0005` 빌드 등록, `i18n/ko` 번역 완비)
- [x] `extensions/vshoon-vsmm` ↔ Htools 서버 연동(`vshoon.vsmm.htools.{enabled,serverUrl,apiToken}`) — 메모 저장·생성·이름 변경·포맷 변환·이동·복제·즐겨찾기·삭제 시 서버 Blob 자동 반영
- [x] VSMM 우클릭 메뉴(`⋮`·행 우클릭·빈 공간 우클릭·에디터 타이틀/컨텍스트)에 **새로 읽어오기**(`vshoon.vsmm.reloadNote`) 및 **서버에서 전체 새로 읽어오기**(`vshoon.vsmm.reloadAll`) 추가 — 외부 수정 내용을 즉시 내려받아 로컬 및 열린 BlockNote/`.txt` 편집기에 반영
- [x] 후속 수정: Htools UI·테마·아이콘을 vs Hoon과 동일하게 통일 — 공식 vs Hoon 브랜드 로고(`code-icon.svg`/`vshoon-logo.png`)와 VSMM/VSsh/DBConn 활동 표시줄 SVG 아이콘 그대로 적용, VS Code/vs Hoon `--vscode-*` Dark/Light Modern 토큰 및 임베드 시 vs Hoon 실시간 테마 변수 브릿지(`postMessage`) 구현
- [x] 후속 수정: VSMM 포커스 아웃 → 포커스 인 시 저장된 최신 데이터(서버 연동 시 Htools 서버, 로컬 모드 시 디스크)와 현재 편집 내용이 다르면 자동으로 확인 팝업(**새로 읽어오기** / **현재 내용 유지**)을 띄워 사용자 선택에 따라 반영 (vs Hoon VSMM 및 Htools 웹/모바일 VSMM 모두 적용, 동일 리비전 유지 선택 시 중복 팝업 방지)
- [x] 후속 수정 2 (vs Hoon UI·동작 100% 정합화 및 버그 수정):
  - SSH 터미널 밝은 테마 통일 (`--vscode-terminal-background`/`#ffffff` 배경, `#333333` 전경, Light ANSI 16색 팔레트, `.xterm`/`.xterm-viewport` 배경 강제 연동)
  - 데스크톱/웹 화면에서 모바일 보조 키바(`.mobile-keybar`) 완전 숨김 (`max-width: 768px` 및 `pointer: coarse` 모바일 터치 기기에서만 표시)
  - SFTP를 SSH 터미널 하단 접이식 패널(`#vssh-sftp-panel` + 드래그 스플리터)로 이동 — 미연결 시 자동 숨김, SSH 연결 시 자동 표시, 상단 토글/닫기 버튼 제공
  - 브라우저 네이티브 `alert`/`confirm`/`prompt` 완전 제거(0건) — 모든 확인·입력·편집 대화상자를 vs Hoon 스타일 내부 모달(`openConfirmModal`/`openPromptModal`/`openModal`)로 교체
  - 입력 필드 외부 브라우저 기본 우클릭 메뉴 차단 및 전 화면 vs Hoon 동일 내부 컨텍스트 메뉴 적용 (VSMM 행/빈 공간, VSsh 폴더/세션/빈 공간/터미널 탭/SFTP 행·빈 공간, DBConn 연결/테이블/컬럼/이력/결과 + SSH 터미널 우클릭 붙여넣기·드래그 복사)
  - VSMM 포커스 복귀 시 변경이 없는데도 "새로 읽어오기"가 뜨던 버그 수정 — vs Hoon `notes.ts`(`knownSavedRev`·`pendingSaves`·CRLF/BOM 정규화 비교)와 Htools `app.js`(서버 `rev` 동일 시 즉시 반환 + 줄바꿈 정규화 비교 + 저장 완료 대기) 양쪽 수정
  - 템플릿 변환기를 모달에서 vs Hoon과 동일한 전용 메인 페이지(`#vsmm-converter-stage`) 및 서버 엔진(`htools/server/converter.mjs`, `POST /api/vsmm/convert`)으로 교체 (`HTML ↔ MD`, `HTML ↔ Text`, `Text ↔ MD`, `Text ↔ 유니코드(ASCII 유지)`, `Text ↔ JSON 객체`, 방향 전환·코드/미리보기·복사·새 노트 저장)
  - DBConn을 vs Hoon과 동일하게 개편 (연결·폴더·스키마·테이블/뷰·PK/컬럼 트리, 접이식 쿼리 이력, 다중 SQL 편집기 탭, `Ctrl+Enter`/`Ctrl+Shift+Enter` 실행, 하단 접이식 쿼리 결과 패널·멀티 결과 탭·핀 고정·열 정렬·열 너비 드래그 조절·`Ctrl+A` 행 선택·구분자 복사) 및 VSMM 빈 공간 더블클릭 새 메모·인라인 `MD`/`TXT` 편집·드래그 이동·단축키(`F2`/`Del`/`Ctrl+C/X/V/D`/`F5`)·자동 저장(600ms)·`#vsmm-note/<uid>` 링크 이동 정합화
- [x] 후속 수정 3 (BlockNote WYSIWYG · SFTP 탐색기 · 레이아웃 아이콘 · SSH UX 정합화):
  - VSMM에 vs Hoon과 동일한 **BlockNote** WYSIWYG 편집기 탑재 (`htools/client/vsmm-blocknote.tsx` → `htools/public/vendor/blocknote/vsmm-blocknote.{js,css}`, `# `/` - `/` ** ` 등 Markdown 즉시 반영, `/` 슬래시 메뉴 + 노트 링크 삽입, `.vsmm` BlockNote JSON 무손실 저장, `.txt` 일반 텍스트 분기, 다크/라이트 테마 실시간 동기화)
  - VSsh 세션 목록 단일 클릭 선택 · **더블클릭**(또는 `Enter`) 연결, `SSH 다시 연결` 버튼 제거
  - 우측 상단에 vs Hoon 동일 **[기본 사이드바 전환 (`Ctrl+B`)]** · **[하단 패널 전환 (`Ctrl+J`)]** 레이아웃 아이콘 추가 (단독 웹 타이틀바 및 vs Hoon 임베드 우측 상단 모두 지원, 기존 텍스트 `SFTP 패널`/`결과 패널` 버튼 대체)
  - SFTP 툴바 버튼(상위·이동·새 폴더·업로드·숨김 파일·새로고침·닫기)을 아이콘으로 통일하고 Windows 탐색기 UX 구현 (`..` 상위 폴더 행, 새 폴더 즉시 생성 후 인라인 이름 입력, `F2`/우클릭 인라인 이름 바꾸기, 다중 선택 `Ctrl`/`Shift`/`Ctrl+A`, 내부 드래그 앤 드롭 이동·OS 파일 드래그 앤 드롭 업로드, 컬럼 정렬, `Backspace`/`Enter`/`Delete`/`F5`)
  - SFTP **편집기로 열기**를 모달 대신 VSsh 메인 패널 탭(`#vssh-file-stage`)으로 열고, 미저장 변경 상태에서 탭 닫기 시 3버튼 내부 모달(**저장 후 닫기** / **저장 안 함** / **취소**)로 서버 업로드 여부 확인
  - SSH 터미널 테마를 vs Hoon `terminalColorRegistry` Light/Dark Modern 전체 `--vscode-terminal-*` 토큰 및 ANSI 16색 팔레트와 일치시키고, 드래그 선택 시 즉시 복사(`navigator.clipboard` + HTTP 폴백) · 우클릭 붙여넣기(`contextmenu`) · 선택 영역 `Ctrl+C` 복사 적용
  - SSH 터미널 테마·폰트·하단 검은 바 수정 — `.theme-light`를 `:root`/`body` 모두에 적용하고 `getComputedStyle(document.body)`로 실제 라이트/다크 토큰을 읽도록 수정, `Consolas, "Courier New", monospace`·`lineHeight: 1.0`·`minimumContrastRatio: 4.5` 및 vs Hoon `terminalPrefs` 실시간 전달 적용, `.xterm-host`/`.xterm-viewport`/`.xterm-screen` 배경 통일 및 `ResizeObserver` 자동 리핏으로 하단 검은 여백 제거
  - SFTP 컬럼 너비 드래그 조절(더블클릭 초기화·`localStorage` 저장) 및 초과 텍스트 말줄임(`...`) + 마우스 호버 전체 내용 툴팁(`title`) 적용
  - 전 모듈 사이드 패널 너비 드래그 조절(`.v-splitter`, `localStorage` 저장·더블클릭 초기화) 및 하단 패널(SFTP·DBConn 쿼리 결과) 높이 드래그 조절·영속화 강화
  - 로컬 WSL 브리지(방식 1-1) 구현 — 원격 Htools 웹·vs Hoon 내장 화면에서 내 PC의 로컬 WSL 배포판(`reg.exe`/`wsl.exe -l -q`)을 원클릭으로 연결해 인터랙티브 PTY 터미널 + 하단 SFTP 파일 탐색기 + 메인 패널 편집기를 모두 사용할 수 있도록 구성. vs Hoon 내에서는 `extensions/vshoon-htools/src/localWslBridge.ts`가 `127.0.0.1` 임의 포트 + 256비트 세션 토큰을 자동 기동·`postMessage` 전달해 무설정 연결, 일반 웹 브라우저에서는 `npm run htools:agent`(`htools/agent/wsl-bridge.mjs`, `127.0.0.1:3081`, `~/.vshoon/htools-agent.json` 0600 토큰, `Access-Control-Allow-Private-Network: true` PNA 헤더) 지원
- [x] 후속 수정 4 (SSH 탭 드래그 분할 · 동시 입력 브로드캐스트 · 클립보드 이미지 붙여넣기):
  - SSH/파일 탭 드래그 앤 드롭으로 같은 그룹 내 순서 변경, 다른 분할 그룹으로 이동, 영역 가장자리(좌/우/상/하) 드롭 화면 분할 및 분할 경계 드래그 크기 조절(더블클릭 50:50 초기화, 빈 분할 그룹 자동 병합) 구현 (`htools/public/vsshWorkspace.js`)
  - `Shift+클릭`으로 SSH 탭 동시 입력 활성화 유지 — 활성화된 탭 중 어디서 입력·붙여넣기·보조 키를 실행해도 활성화된 모든 SSH 탭에 동일하게 전달(비활성 탭은 단독 입력 유지, 활성 탭·분할 창 녹색 표시 및 상단 `동시 입력 N` 배지)
  - SSH 탭 및 탭 막대 우클릭 메뉴에 **현재 탭 활성화** / **현재 탭 비활성화**, **전체 활성화** / **전체 비활성화** 및 분할 메뉴(`오른쪽으로 분할`/`아래로 분할`) 추가
  - 클립보드 이미지 붙여넣기 지원 (`Ctrl+V` 네이티브 `paste` + 60ms Clipboard API 폴백, `Ctrl+Shift+V`, `Alt+V`, 우클릭 붙여넣기, 모바일 붙여넣기 버튼, 터미널 OS 파일 드래그 앤 드롭) — 클립보드 이미지를 원격 SSH(SFTP) 또는 로컬 WSL의 `/tmp/htools-clip-*.png`로 자동 업로드하고 DEC Bracketed Paste(`\x1b[200~...\x1b[201~`)로 경로를 전달해 Claude Code·Codex CLI·Gemini CLI 등 AI CLI 환경에서 즉시 이미지 첨부 가능(동시 입력 시 동일 세션 중복 업로드 방지)
- [x] 후속 수정 5 (모달 UX · PWA 설치 · SSH 세션 유지 · SQL Blob 저장/정리):
  - 모달 백그라운드 어두운 오버레이 제거(`background: transparent`), 모달 외부 클릭 시 닫히지 않도록 변경, 모달 헤더 드래그로 위치 이동 및 세션 중 위치 유지(더블클릭 시 가운데 정렬) 구현
  - PWA 설치 및 레이아웃 개선 — `favicon.ico`(16/32/48)·`icon-32.png`·`icon-180.png`·`icon-192.png`·`icon-512.png`(`any`/`maskable` 분리) 및 `manifest.webmanifest`(`display: standalone`, `display_override: ["window-controls-overlay", "standalone"]`)·`sw.js`(`htools-shell-v12`) 완비, 기존 상단 HTML 타이틀바(`#desktop-titlebar`) 제거 후 좌측 활동 표시줄 상단 브랜드 아이콘(`.activity-brand`)·PWA WCO 타이틀 아이콘(`.wco-titlebar`) 배치, 사이드바·하단 패널 전환 버튼을 최하단 상태바(`#desktop-statusbar`)로 이동, Htools 서버 내장 HTTPS/TLS(`tlsCert`/`tlsKey`) 옵션 지원 추가
  - SSH/로컬 WSL 세션 유지 구현 — 서버(`VsshService`) 및 로컬 WSL 브리지(`wsl-bridge.mjs`, `localWslBridge.ts`)가 `terminalId` 단위로 라이브 PTY와 256KB 스크롤백을 유지(연결 해제 시 30분 유예, 명시적 탭 닫기·잠금 시 즉시 종료)하고, 클라이언트는 `sessionStorage`에 열린 탭·분할 레이아웃·동시 입력 상태·SFTP 경로를 보관해 새로고침이나 다른 페이지 이동 후 복귀해도 실행 중이던 SSH/WSL 세션과 화면 기록을 그대로 재연결·복구
  - DBConn SQL 쿼리 페이지를 서버 Blob(`blob/sql/*.sql` + `.sql-meta.json`, `htools/server/sqlStore.mjs`)에 자동 저장·관리하도록 전환(탭 생성·편집·`Ctrl+S` 즉시 저장·이름 바꾸기·복제·삭제)하고, 설정 페이지에 **SQL 쿼리 파일 관리 (Blob)** 카드(파일 목록·용량/빈 파일 요약·빈 파일 정리·7일/30일 이상 정리·선택 삭제·전체 정리) 추가
  - Docker Compose 운영 배포 구성 (`htools/Dockerfile`, `htools/.dockerignore`, `htools/docker-compose.yml`, `/app/Htools/docker-compose.yml`, `/app/Htools/.env.production`) — `ghcr.io/daybee01-coder/htools:latest`, 포트 `3030`, Blob `/data/htools`, `USER node`(UID 1000), `healthcheck` 적용 및 `/app/Htools` 컨테이너 기동 확인(GHCR 푸시는 `write:packages` 스코프 PAT 로그인 후 실행)
- [x] 후속 수정 6 (VSMM 이름바꾸기·포맷 변환 안정화 및 SSH/DB 로컬 브리지 루프백 접속 옵션):
  - VSMM 인라인 이름바꾸기 조기 종료 수정(시작 220ms 포커스 안정화 가드·한글 IME `isComposing` 처리·`keydown` 전파 차단·DOM 분리 시 `blur` 무시·이름바꾸기 중 트리 재렌더 방지) 및 `MD → TXT` 간헐적 오류 수정(변환 전 자동저장 타이머 취소·진행 중 저장 대기·미저장 내용 선반영 후 `dirty` 해제, `blocksToPlainText` 표/구분선 지원 추가)
  - SSH 세션 및 DB 커넥션 입력 모달에 **내 PC(로컬 브리지 127.0.0.1)에서 연결** 체크박스(`useLocalBridge`) 및 `[로컬]` 배지 추가 — 체크된 세션·커넥션은 서버 암호화 볼트에서 접속정보를 받아 내 PC의 `127.0.0.1:3081` 단일 파일 에이전트(`htools-agent.cjs`, `npm --prefix htools run build:agent`로 `ssh2`·`pg`·`mysql2`·`oracledb` Thin 순수 JS 번들)를 통해 SSH·SFTP·클립보드 이미지 업로드·DB 테스트/카탈로그/컬럼/쿼리를 직접 실행
- [x] 후속 수정 7 (하단 SFTP 듀얼 패널 로컬 PC 파일 탐색기 · OS 탐색기 열기 · 양방향 전송 · Cloudflare 바이패스 · VSsh UX 개선):
  - 로컬 브리지(`htools/agent/wsl-bridge.mjs`·`htools-agent.cjs` 및 vs Hoon 내장 `extensions/vshoon-htools/src/localWslBridge.ts`)에 호스트 PC 로컬 파일시스템 API(`/api/local-fs/{list,mkdir,rename,delete,read-text,write-text,download,upload,open-explorer,transfer-to-wsl,transfer-from-wsl,transfer-to-ssh,transfer-from-ssh}`) 추가
  - 데스크톱 하단 SFTP 패널을 **듀얼 패널**(`로컬(내 PC)` 좌측 | `원격(SSH/WSL)` 우측 + 중앙 스플리터·`로컬 패널` 토글 버튼)로 확장(로컬 브리지 연결 시 자동 표시, 모바일/브리지 미연결 시 기존 단일 원격 패널 유지)
  - 로컬 PC 기본 경로를 Windows `D:\`로 고정하고 경로 이동 버튼(`#local-fs-go`, `#sftp-go`, Enter 이동 유지) 및 드라이브 선택 메뉴(`#local-fs-drives`) 제거, 백그라운드 숨김 데몬(`SW_HIDE`) 환경에서도 정상 동작하도록 `Start-Process -WindowStyle Normal`(파일은 `explorer.exe /select`)로 **OS 탐색기에서 열기** 수정
  - 로컬 PC ↔ 원격(로컬 WSL · 루프백 SSH · 서버 경유 SSH) 간 파일·폴더 **양방향 드래그 앤 드롭 및 우클릭 업로드/다운로드** 지원
  - Cloudflare Access 로그인 세션(`Cf-Access-Authenticated-User-Email`·`Cf-Access-Jwt-Assertion`·`CF_Authorization` 만료 검증 + `HTOOLS_CF_ALLOWED_EMAILS`/`HTOOLS_CF_ACCESS_BYPASS` 옵션) 존재 시 마스터 비밀번호 인증 자동 바이패스 및 재기동 유지(`_vault/cf-unlock.key` 0600) 구현
  - VSsh 트리에서 SSH 세션·폴더 **드래그 앤 드롭 폴더 이동**(최상위 드롭·순환 이동 방지 포함, `POST /api/vssh/{sessions,folders}/:id/move`) 추가, 세션 저장 모달에서 인증 방식(`비밀번호` / `OpenSSH 개인키`)에 따라 해당 입력창만 동적 표시, 브라우저 최상단과 앱 상단 사이 구분선(`border-top`) 추가
- [x] 후속 수정 8 (DBConn vs Hoon UI 정합화 · `Ctrl+Space` SQL 자동완성 · VSsh/DBConn 폴더 접기 & 드래그 이동):
  - vs Hoon 공식 DB 방언 SVG 아이콘 24종(`htools/public/icons/dialects/*.svg`, `mysql`/`mariadb`/`postgres`/`oracle` × 연결 상태 `on`/`off` × 환경 `development`/`staging`/`production`)을 Htools DBConn 트리에 그대로 적용
  - DBConn 상단의 활성 연결 선택 및 최대 행 수 선택을 최하단 우측 상태바(`#statusbar-db-controls`, 운영/스테이징 환경 색상 배지 및 방언 아이콘 포함)로 이동하고, 상단 `실행`·`전체 실행` 버튼을 vs Hoon 동일 아이콘(`▶` / `▶▶`)으로 교체
  - DBConn SQL 편집기 `Ctrl+Space` 문맥 인식 자동완성(`htools/public/sqlAutocomplete.js`) 추가 — `FROM`/`JOIN` 테이블·스키마 우선 추천, `별칭.`/`스키마.` 한정 컬럼·테이블 추천, 미캐시 테이블 컬럼 지연 조회, 방언별(MySQL/MariaDB/PostgreSQL/Oracle) 키워드·함수 추천, 캐럿 위치 플로팅 팝업(`Enter`/`Tab`/`↑`/`↓`/`Esc`) 지원
  - VSsh 및 DBConn 사이드바 트리에 **폴더 접기/펼치기**(`localStorage` 영속화, 검색 시 자동 펼침, 하위 항목 수 표시)와 DBConn 커넥션/폴더 **드래그 앤 드롭 폴더 이동**(`POST /api/dbconn/profiles/:id/move`, `POST /api/dbconn/folders/move`, 최상위 이동 및 순환 이동 방지 포함) 추가
- [x] 후속 수정 9 (상태바 재배치·커스텀 피커·다중 SQL 실행·사이드바 스크롤바 정리·WSL 세션 통합·선택 폴더 자동 생성):
  - 좌측 하단 모듈명(`#statusbar-mode`)을 제거하고 그 자리에 DB 연결 정보·최대 행 수 선택을 배치, 기본 `<select>`를 vs Hoon 테마와 일치하는 커스텀 상향 팝오버 메뉴(`#statusbar-picker-menu`, 방언 SVG 아이콘·환경 강조·호스트 정보·체크 표시)로 교체하고 사이드바/하단 패널 전환 버튼을 상태바 최우측으로 이동
  - 다중 SQL 문장 실행 오류 수정(`htools/server/dbExecutor.mjs`의 `splitSqlStatements` 토크나이저 및 단일 커넥션 순차 실행 — 문자열/주석/PostgreSQL `$$...$$` 내부 `;` 무시, 문장별 읽기 전용 가드, 다중 결과 탭 분리 표시, `htools-agent.cjs` 번들 재빌드)
  - 사이드패널 목록(`.sidebar .tree-list`/`.sidebar-scroll`/`.section-scroll`) 스크롤바를 숨겨(`scrollbar-width: none` / `width: 0`) 항목 수 변화 시 UI 가로 어긋남을 제거하고 전역 스크롤바를 6px 둥근 썸으로 정리
  - VSsh의 별도 WSL 버튼을 제거하고 로컬 WSL 배포판을 일반 세션(`sessionType: 'wsl'`)으로 VSsh 목록에 자동 동기화·표시(드래그 앤 드롭 폴더 이동·편집·삭제·새 세션 모달에서 SSH/로컬 WSL 선택 가능)
  - VSsh·DBConn 세션 추가/편집 모달의 폴더 선택 필드를 제거하고, 사이드바에서 선택된 폴더에 바로 생성(미선택 시 최상위 생성)하도록 변경
- [x] 후속 수정 10 (DBConn 연결 상태 일관화·행 압축 수정·전체 DB 객체 트리·다중 선택·DROP·DDL 추출·객체 상세·EXPLAIN·URL/내보내기 — vs Hoon DBConn 완전 정합화):
  - DB 연결 상태 일관화(`state.dbconn.connectedProfileIds` + `sessionStorage` 새로고침 복원 + 우클릭/상태바 `연결 해제`) 및 `.tree-row { flex: none; }` 적용으로 테이블 펼침 시 행·폰트 압축 현상 수정
  - `htools/server/dbExecutor.mjs` 확장(MySQL·MariaDB·PostgreSQL·Oracle 전 방언): 스키마 아래 **테이블 / 뷰 / 인덱스 / 시퀀스 / 함수·프로시저 / 기타 객체(동의어·타입)** 계층 조회, Oracle PK/기본값/코멘트 조회 보강, 객체 상세(`컬럼·인덱스·외래 키·속성·DDL`), 다중 객체 **DDL 추출**(새 SQL 탭/클립보드), 다중 객체 **삭제(`DROP`)**(운영 DB `DROP` 입력 보호 포함), **`EXPLAIN` / `EXPLAIN ANALYZE`** 실행 계획 지원 및 `htools-agent.cjs` 재번들링
  - DBConn 트리 객체 **다중 선택**(`Ctrl+클릭`·`Shift+클릭`·`Delete` 삭제·`Esc` 해제) 및 우클릭 메뉴(상위 200건·상세 보기·`SELECT`/`INSERT` 쿼리 생성·단일/다중 DDL 추출·단일/다중 삭제) 구현
  - 그 외 vs Hoon DBConn 기능 정합화: **URL로 커넥션 추가**(`#db-add-url`) 및 **연결 URL 복사**, SQL 편집기 우클릭 메뉴(`실행`·`전체 실행`·`EXPLAIN`·`EXPLAIN ANALYZE`·`자동완성`·`저장`), 쿼리 결과 **CSV/JSON 내보내기**(`#db-export-result`), 자동완성 뷰·시퀀스·함수/프로시저 지원 확장
- [x] 후속 수정 11 (VSMM 저장 아이콘 · 메인패널 내 메모 창모드 · 사이드패널 검색란 UI 통일):
  - VSMM 편집기 상단 저장 버튼(`#vsmm-save-note`)을 텍스트 버튼에서 아이콘 버튼(`.icon-btn.vsmm-save-icon`, 미저장 시 `.dirty` 강조)으로 변경
  - VSMM 편집 영역을 VSsh와 동일한 **다중 탭 + 드래그 앤 드롭 좌/우/상/하 분단(Split Panes)** 구조(`#vsmm-panes-root`)로 개편하고, 탭·목록 더블클릭 또는 창모드 분리 버튼으로 **뒤쪽 메인 패널(탭/분단)에서 완전 분리**되는 Windows 스타일 **메모 창모드**(`#vsmm-windows-layer`, `#vsmm-windows-stage`, `#vsmm-window-dock`, 최소화 `—`·최대화/복원 `□`/`❐`·닫기 `×`·8방향 크기 조절·하단 작업표시줄·계단식/바둑판 정렬·메인 패널/오른쪽 분단 재도킹) 통합 구현
  - Cloudflare/브라우저 정적 파일 캐시로 UI 변경이 지연 반영되지 않도록 `serveStaticFile`에 `Cache-Control: no-store`·`CDN-Cache-Control: no-store`·`Cloudflare-CDN-Cache-Control: no-store` 및 번들 쿼리 버전(`?v=27`) 적용
  - VSMM(`#vsmm-search`) · VSsh(`#vssh-search`) · DBConn(`#db-search` 신규 추가, 폴더·연결·연결된 스키마/테이블/객체 검색 및 자동 펼침) 3개 모듈 사이드패널 검색란을 단일 `.sidebar-search-box` UI로 통일
  - PWA Window Controls Overlay(`.wco-titlebar`) 활성 시 사이드바·하단 패널 전환 버튼을 최상단 타이틀바 우측(`env(titlebar-area-width)` 내부, `no-drag`)으로 이동하고 하단 중복 버튼·활동 표시줄 중복 로고 숨김 처리
- [x] 검증: `npm --prefix htools run build:agent`(1.9MB `htools-agent.cjs`), `npm run test:htools`(19건, `buildDropObjectSql`·`buildApproximateTableDdl`·읽기 전용 DROP 차단·`splitSqlStatements`·WSL 세션·`sqlAutocomplete` 4건·DBConn/VSsh 이동·Cloudflare Access 바이패스·`/api/local-fs/*`·`SqlStore`·`VsmmStore`·분할/동시입력/이미지 붙여넣기·로컬 WSL PTY 재연결·HTTP E2E 포함), `app.js`·`sqlAutocomplete.js`·`vsshWorkspace.js`·`sw.js`·서버/에이전트 문법·DOM ID 정합성 검사, `npm run sync:check -- --offline`(520개 파일 일치), `/app/Htools` 재빌드·포트 3030 기동 확인 통과 (`vshoon-htools` 확장 컴파일은 `.core` 의존성이 설치된 Windows 환경에서 확인)
- [ ] Windows 데스크톱 vs Hoon 빌드에서 Htools 풀스크린 UI 및 실제 모바일 PWA 설치 체감 확인
