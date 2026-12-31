# Htools 검증 경로

## 테스트 범위 선택

- 대분류는 메뉴(VSMM, VSsh, DBConn)다. 중분류는 배포 전에 함께 확인할 사용자 기능이고, 소분류는 결과를 확인할 수 있는 개별 동작이다. 예를 들어 `VSMM > 메모 관리 > 본문 저장`으로 분류하고, 케이스 이름에는 `이전 저장 응답이 늦어도 최신 본문을 유지한다`처럼 기대 결과를 적는다.
- 개발 중에는 수정한 소분류의 단위 테스트부터 실행한다. 파일 저장, API, 브라우저 동작이 바뀌면 같은 소분류의 관련 통합·브라우저 테스트도 실행한다.
- 배포 전에는 변경된 소분류가 속한 **중분류의 테스트 묶음**을 실행한다. 공통 모듈을 바꾸면 공용 코드 자체와 실제로 영향받는 모든 중분류를 확인한다. 같은 명령이나 테스트 파일은 한 번만 실행하고, 추가 빌드가 필요 없는 테스트 파일은 `node --test <경로1> <경로2>`로 묶는다.
- TypeScript나 타입 설정을 바꾸면 `npm run typecheck`를 추가한다. 전체 검증(`npm run typecheck`, `npm test`, `npm run test:browser`)은 사용자가 요청할 때만 한다. 영향 범위를 특정할 수 없으면 이유를 알리고 전체 검증 여부를 묻는다.
- 문서만 바뀐 작업은 상위 에이전트가 `git diff --check`와 변경된 링크·파일 경로를 확인한다. 패키지 설치도 상위 에이전트가 맡는다.

## 메뉴별 테스트

표의 테스트 파일은 저장소 루트에서 `node --test <경로>`로 실행한다. 개발 중 한 파일에서 독립 실행이 가능한 케이스는 `node --test-name-pattern='<케이스 이름 또는 패턴>' <경로>`로 고른다. 일치하는 케이스가 없어도 종료 코드는 0이므로, 실행 건수가 0이면 통과로 보지 않는다. 브라우저 테스트에는 Chrome이 필요하며, 필요하면 `CHROME_PATH`로 경로를 지정한다.

| 대분류 | 중분류 | 소분류 예시 | 관련 테스트 | 자동 검증 안 됨 |
| --- | --- | --- | --- | --- |
| VSMM | 메모 관리 | 생성, 본문 저장, 이름·형식 변경, 삭제 | `tests/server/vsmm-store.test.mjs`, `tests/browser/vsmm-workspace.browser.mjs`, `tests/browser/vsmm-floating-windows.browser.mjs`. 메모 API 변경 시 서버 E2E 추가 | 트리에서 메모를 만들거나 지우는 화면 조작 |
| VSMM | 메모 계층 관리 | 하위 메모 추가, 계층 이동, 하위 메모 포함 삭제 | `tests/server/vsmm-store.test.mjs`. 메모 API 변경 시 서버 E2E 추가 | 계층 이동, 트리 화면 조작 |
| VSMM | 탭·분할 | 탭 열기·닫기·이동, 분할, 빈 칸 합치기 | `tests/browser/vsmm-workspace.browser.mjs` | - |
| VSMM | 창 관리 | 창으로 열기, 탭과 창 전환, 창 크기 변경 | `tests/browser/vsmm-floating-windows.browser.mjs` | - |
| VSMM | 미리 알림 | 일정 저장, 미루기, 중복 알림 방지 | `tests/server/vsmm-store.test.mjs`, `tests/browser/vsmm-floating-windows.browser.mjs` | 알림 표시 화면 |
| VSsh | 연결 프로필 관리 | SSH·WSL 프로필 등록, 조회, 폴더 이동 | 서버 E2E | 프로필 등록·이동 화면 |
| VSsh | 터미널 연결·복원 | SSH·WSL 연결, 재접속, 세션 복원 | 로컬 브리지 검증, `tests/browser/auth-session.browser.mjs`. 서버 터미널 API 변경 시 서버 E2E 추가 | 실제 SSH·WSL 접속, 서버 직접 연결 터미널, SSH 재접속 |
| VSsh | 터미널 탭·분할 | 탭 이동, 분할, 빈 칸 합치기 | `tests/client/pane-layout.test.mjs` | 탭을 끌어 옮기거나 나누는 화면 조작(배치 계산만 확인) |
| VSsh | 터미널 입력 | 한글 조합 확정, 붙여넣기, 여러 탭에 입력 전송 | `tests/client/terminal-ime.test.mjs`, `tests/client/pane-layout.test.mjs`, `npm run test:ime` | 여러 탭에 입력을 보내는 화면 조작(대상 선택만 확인) |
| VSsh | 파일 관리·전송 | SSH SFTP·WSL·로컬 파일 목록, 이름 변경, 업로드·다운로드 | 로컬 브리지 검증(WSL·로컬 파일). SSH SFTP 변경 시 해당 연결 경로와 파일 작업의 별도 검증 필요 | SSH SFTP, 실제 WSL 파일, 탐색기 화면 |
| DBConn | 연결 프로필 관리 | 등록, 폴더 이동, 연결 상태 복원 | 서버 E2E, `tests/browser/dbconn-tree.browser.mjs`, `tests/browser/auth-session.browser.mjs` | 실제 DB 접속, 프로필 등록 화면 |
| DBConn | 객체 탐색 | 스키마·객체 펼치기, 검색, 상세·DDL 보기 | `tests/browser/dbconn-tree.browser.mjs`. 객체 API·DDL 변경 시 서버 E2E, 로컬 경로에 영향이 있으면 로컬 브리지 검증 추가 | 실제 DB의 카탈로그·상세 조회(브라우저 테스트는 가짜 응답 사용) |
| DBConn | SQL 편집 | 자동완성, 별칭으로 컬럼 찾기, 주석 안에서 제안 숨기기 | `tests/client/sql-suggestions.test.mjs` | 편집기 화면에서 제안 표시·선택 |
| DBConn | 쿼리 실행 | 문장 분리, 조회, 읽기 전용 연결의 쓰기 차단 | 서버 E2E. 로컬 경로에 영향이 있으면 로컬 브리지 검증 추가 | 실제 DB 조회와 결과 표시(쓰기 차단과 문장 분리만 확인) |
| DBConn | SQL 파일 관리 | 저장, 이름 변경, 오래된 파일 정리 | `tests/server/sql-store.test.mjs`. SQL 파일 API 변경 시 서버 E2E 추가 | 편집기 탭에서 저장하는 화면 조작 |

- **서버 E2E**는 `npm run build:web` 후 `node --test tests/server/server.test.mjs`로 실행한다. 인증과 여러 메뉴의 API, 빌드된 화면 파일을 한 파일에서 확인한다. 전체 검증의 `npm test`에는 전체 빌드와 이 서버 E2E가 포함된다.
- **로컬 브리지 검증**은 `node --test tests/agent/bridge.test.mjs`로 실행한다. 브리지 인증, WSL 터미널·파일, 로컬 파일, SSH 준비 요청, DB 읽기 전용 제한을 확인한다.
- `npm run test:ime`은 xterm과 Ghostty 브라우저 테스트만 실행한다. `npm run test:browser`는 이 테스트를 포함해 브라우저 전체를 실행한다.
- 변경한 동작이 `자동 검증 안 됨`에 있으면 표의 테스트가 통과해도 검증된 것이 아니다. 해당 동작의 테스트를 추가하거나 임시 데이터로 재현하고, 할 수 없으면 미검증으로 사용자에게 알린다. 테스트를 추가하면 표도 고친다.

## 공통 변경의 영향 범위

| 변경한 동작 | 추가로 확인할 범위 |
| --- | --- |
| 메모 탭과 창의 공통 저장(`src/client/vsmm/note-save.ts`) | VSMM 메모 관리에서 탭·창의 저장 흐름 모두 |
| 공용 탭 이동·분할(`src/client/layout/pane-layout.ts`) | VSMM 탭·분할, VSsh 터미널 탭·분할 |
| 공용 로그인·세션, 자격 증명 저장 | `tests/browser/auth-session.browser.mjs`, 서버 E2E. 자격 증명 저장 변경 시 `tests/server/crypto-vault.test.mjs`와 VSsh·DBConn 연결 프로필 관리 추가 |
| 공용 DB·SSH 구현, 로컬 브리지 | 서버 E2E와 로컬 브리지 검증 중 변경된 경로를 실행한다. `useLocalBridge` 분기 또는 양쪽이 쓰는 코드가 바뀌면 서버 직접 연결과 로컬 브리지 경로를 모두 확인하고, DBConn 또는 VSsh의 영향을 받는 중분류를 추가한다. 예를 들어 공용 DB 카탈로그 응답이 바뀌면 객체 탐색과 SQL 편집을 함께 확인한다. |
| 화면 번들·정적 자산·PWA | 서버 E2E와 변경된 화면 동작을 확인하는 브라우저 테스트 |

표에 없는 공통 변경은 호출부를 따라 영향 범위를 정한다. 세 메뉴의 진입에 걸친 변경은 공통 테스트와 각 메뉴의 대표 진입 흐름을 확인한다.

## test-runner 위임과 결과

1. 상위 에이전트가 이 문서로 범위를 정하고, 대상 중분류와 선행 빌드를 포함한 실행 명령만 `test-runner`에게 한 번에 전달한다. 누락 여부와 `자동 검증 안 됨` 항목은 위임하기 전에 상위 에이전트가 확인한다.
2. `test-runner`는 받은 명령만 저장소 루트에서 실행한다. 이 문서를 읽거나 범위를 다시 판단하지 않는다.
3. `test-runner`는 명령별 종료 코드와 통과·실패·건너뜀 건수를 보고하고, 실패했을 때만 오류와 로그 경로를 덧붙인다. 상위 에이전트는 여기에 검증한 분류와 미검증 동작을 더해 사용자에게 알린다.
4. 배포 전에는 해당 중분류의 검증을 모두 통과해야 한다. 같은 Git 트리에서 해당 범위를 이미 통과했다면 결과를 재사용한다. 개발 중 소분류만 확인했다면 배포에 필요한 나머지 테스트를 실행한다.
