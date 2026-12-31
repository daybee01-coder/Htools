# Htools 개발 기록

최신 날짜를 위에 적는다. 정리(커밋) 시 해당 일자의 내용을 요약해 커밋 메시지로 쓴다.

## 2026-12-31
- [x] `npm run verify`가 모듈을 불러오는 순서와 공용 테스트 도우미의 import 경로를 확인하도록 보완. npm 스크립트 변경은 직접 확인할 명령으로 알리고, 로컬 포트를 여는 테스트를 실행할 때만 포트를 검사
- [x] 위 변경을 검토해 `npm run verify` 수정: npm 스크립트와 코드가 함께 바뀌면 코드 테스트도 실행한 뒤 종료 코드 2로 알림(이전에는 테스트 없이 끝남). `localPortTests`에 빠진 테스트를 분류 오류로 알리고, `--dry-run`에서도 `확인 필요`를 표시
- [x] 개발 중인 Haint를 `tests/feature-map.json`의 `inProgress`에 등록해 분류·테스트 검사에서 제외. 검증 결과에는 `확인 필요`로 표시하고 타입 검사는 유지. 개발을 마치면 항목을 지우고 분류를 등록해야 함
- [x] 서브에이전트가 맡은 일을 하지 못하면 메인이 대신 실행하지 않고, 원인을 분석해 해결 방법과 추천안을 보고한 뒤 사용자 결정을 기다리도록 하고, 테스트 실패는 개발 중 검증이면 메인이 고치고 전체·배포 전 검증이면 보고만 하도록 `COMMON.md`와 `docs/verification.md`에 추가
- [x] 비어 있던 테스트 케이스를 실제 서버·SSH·로컬 브리지·PostgreSQL·MariaDB·Chrome으로 추가(전체 34개 파일, 통과 303건, 약 2분). 실제 Windows WSL, Oracle, 기기 앱 설치, 실제 배포는 수동 확인으로 남김
- [x] 코덱스 검토를 반영해 `npm run verify` 보완: 실행에 쓰는 import의 출처만 바뀐 경우, 배포 전 여러 단계를 거친 영향, 공용 테스트 도우미만 바뀐 경우를 놓치지 않음. 아직 고치지 않은 버그와 건너뛴 테스트는 따로 표시
- [x] 테스트로 찾은 버그 6건 수정: DB 날짜·시각을 저장된 값 그대로 표시(Oracle은 실제 DB 미확인), 접속하지 못한 DB는 연결됨으로 바꾸지 않고 이유를 표시, MySQL·MariaDB의 큰 정수를 정확하게 표시, 변환 미리보기의 HTML을 DOMPurify로 정화(의존성 추가), Esc로 모달을 닫으면 닫기 버튼과 똑같이 취소로 처리해 이후 메모 변경도 알림, 로컬 브리지의 원격 파일을 브라우저로 다운로드. 로컬 브리지 경유 DB에 적용하려면 사용자 PC의 에이전트도 새로 설치해야 함
- [ ] 가끔 실패하는 테스트 2건(이번 수정 전 코드에서도 같은 오류로 재현): `app-sftp`의 저장 실패 후 탭 닫기, `app-shell`의 SQL 파일 전체 정리
- [ ] 테스트로 찾은 버그(각각 `todo` 테스트가 있음): MariaDB 실행 계획 측정 실패, 복사한 SSH 세션·DB 연결에 암호가 빠짐, SSH 접속 실패 이유가 바로 덮임, 정렬하면 다른 행이 선택됨, 이력에서 넣은 SQL이 저장되지 않음, URL의 80번 포트 무시. 보류: 읽기 전용 DB의 변경 구문 차단, 하위 메모 삭제
- [x] 모든 함수와 API를 소분류 102개로 나눈 `tests/feature-map.json`과, 바뀐 함수에 필요한 테스트만 실행하는 `npm run verify`를 추가. 개발 중에는 소분류, 배포 전에는 중분류를 검증하고 전체 검증은 사용자가 요청할 때만 진행. 분류되지 않은 함수·API는 실패로, 테스트가 없는 케이스는 미검증으로 표시. Claude와 Codex가 같은 명령을 쓰도록 공통 지침과 배포 절차를 정리하고 이전 문서는 `docs/archive/2026-12-31-verification/`에 보관. 전체 129건 통과
- [x] 배포 전 `test:browser`로 Chrome 전체를 검증하고 `test:ime`은 xterm·Ghostty만 실행하도록 조정. 메모와 터미널의 탭·분할 로직을 `layout/pane-layout.ts`로 옮기고, 메모 탭과 창의 저장 순서·본문 전송을 `vsmm/note-save.ts`로 통합. 타입 검사, `npm test` 36건, `test:browser` 93건(26.19초), `test:ime` 20건(6.70초) 통과
- [x] Claude와 Codex의 공통 지침, 검증 경로, 배포 절차와 최근 클라이언트 변경을 검토. 정적 import 비교로 36개 파일에 걸친 순환이 해소됐음을 확인. 타입 검사, `npm test` 36건, Chrome 전체 93건(24.90초), 터미널 Chrome 20건(6.56초) 통과. 메모·로그인·DB 트리 회귀 테스트를 배포 검증에 포함하고, 터미널 입력만 확인할 때 실행할 명령의 분리를 제안
- [x] 메모 탭 버그 수정: 분할 화면에서 포커스가 없는 칸의 탭과 버튼도 한 번 눌러 동작. 탭을 제자리에 놓으면 순서를 바꾸지 않음
- [x] 메모 버그 수정: 저장에 실패하면 창과 탭을 닫지 않고 알림. 저장 중에 입력한 내용은 이어서 저장하고, 겹친 저장은 순서대로 전송. 같은 메모의 창이 중복으로 열리지 않으며, 이름을 바꾸면 창의 접근성 이름도 갱신
- [x] 로그인된 채로 연 화면에서 세션이 만료되면 최초 암호 설정 대신 로그인 화면을 표시
- [x] SSH 탭을 모두 닫거나 복원하지 못해도 DB 연결 상태를 유지
- [x] DB 트리 버그 수정: 검색이나 접기로 가려진 객체를 다중 선택 메뉴와 Delete 키의 대상에서 제외. 폴더 삭제 실패 시 오류 표시. 검색 중에 폴더를 눌러도 접힘 상태를 바꾸지 않음
- [x] 메모 작업 영역의 `buildVsmmLayoutDom`(320줄)을 분할하고, 분할선은 `vsmm/pane-splitter.ts`, 탭을 놓는 영역은 `vsmm/pane-drop.ts`로 분리. 변경 전후에 모두 통과하는 브라우저 테스트 22건 추가
- [x] 메모 창의 `openVsmmFloatingWindow`(339줄)를 분할하고, 창 DOM 생성은 `vsmm/floating-window-element.ts`, 위치·드래그·크기 조절은 `vsmm/floating-window-geometry.ts`로 분리. 변경 전후에 모두 통과하는 브라우저 테스트 22건 추가
- [x] DB 연결 트리의 `renderDbProfiles`(432줄)를 렌더 단위별 함수로 분할하고, 검색 판정을 `dbconn/tree-search.ts`로 분리. 변경 전후에 모두 통과하는 브라우저 테스트 9건 추가
- [x] 클라이언트의 기능 폴더 사이 순환 import 제거(36개 파일 순환 → vssh·sftp, dbconn, vsmm 각 묶음 내부 순환만 남음). 401 처리와 탭 전환 동작은 `layout/events.ts`에서 등록. 변경 전후 브라우저 동작 비교에서 차이 없음
- [x] 운영 이미지를 지원이 끝난 Node.js 20에서 24로 변경. 로컬 모듈은 사용자 PC의 Node.js 20에서도 실행되도록 빌드 대상을 유지
- [x] 배포 이미지에 `latest`와 함께 `tree-<Git 트리 ID>` 태그를 붙여 푸시하고, 이전 이미지로 되돌리는 절차를 문서화
- [x] 토큰 절감: 코드는 필요한 범위만 읽고, 문서만 수정했을 때는 `test-runner` 없이 직접 검증하도록 지침 변경. vsHoon 이력을 `docs/history/vshoon.md`로 분리
- [x] 배포 순서를 운영 배포 → 커밋 → 푸시로 변경. 푸시 가능 여부는 배포 전에 확인하고, 배포에 실패하면 커밋하지 않으며, VSsh 연결이 끊겨도 `release.sh`가 끝까지 진행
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

분리 이전 vsHoon 이력은 [docs/history/vshoon.md](docs/history/vshoon.md)에 있다.
