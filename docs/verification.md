# Htools 검증 경로

상위 에이전트가 변경 범위와 아래 명령을 골라 `test-runner`에게 전달한다. 여러 범위가 겹치면 필요한 명령을 모아 한 번에 맡긴다. 패키지 설치와 문서만 수정했을 때의 검증은 상위 에이전트가 직접 한다.

운영 배포까지 바로 진행하는 작업은 [배포 절차](deployment.md)에 따라 Git 트리 ID를 먼저 기록하고, 아래 배포 전 검증 행의 명령을 한 번 실행한다. 같은 트리에서 배포 전 검증을 이미 통과했다면 그 결과를 재사용한다.

| 변경 범위 | 검증 명령 |
| --- | --- |
| 문서만 수정 | `git diff --check` 및 변경한 링크·파일 경로 확인 |
| SQL 자동완성 | `node --test tests/client/sql-suggestions.test.mjs` |
| DB 연결 트리 | `node --test tests/browser/dbconn-tree.browser.mjs` (Chrome 필요) |
| 메모 창 | `node --test tests/browser/vsmm-floating-windows.browser.mjs` (Chrome 필요) |
| 메모 탭·분할 화면 | `node --test tests/browser/vsmm-workspace.browser.mjs` (Chrome 필요) |
| 메모 탭과 창의 공통 저장 로직 | 메모 탭·분할 화면 및 메모 창 검증 |
| 로그인·세션 만료·연결 상태 복원 | `node --test tests/browser/auth-session.browser.mjs` (Chrome 필요) |
| 터미널 패널 배치 | `node --test tests/client/pane-layout.test.mjs` |
| 메모와 터미널이 공유하는 탭·분할 로직 | 터미널 패널 배치 및 메모 탭·분할 화면 검증 |
| 터미널 한글 입력 | `node --test tests/client/terminal-ime.test.mjs`, `npm run test:ime` |
| 화면 번들·정적 자산·PWA | 아래 서버 API 검증 |
| 메모·SQL 저장소·볼트 | `node --test`에 각각 `tests/server/vsmm-store.test.mjs`, `tests/server/sql-store.test.mjs`, `tests/server/crypto-vault.test.mjs` 중 관련 파일을 지정 |
| 서버 API | `npm run build:web` 후 `node --test tests/server/server.test.mjs` |
| 로컬 브리지 | `node --test tests/agent/bridge.test.mjs` |
| 서버와 브리지가 공유하는 DB·SSH 코드 | 서버 API 및 로컬 브리지 검증 |
| TypeScript 변경 | 관련 테스트에 `npm run typecheck` 추가 |
| 배포 전 검증 | `npm run typecheck`, `npm test`, `npm run test:browser` |

`npm test`에는 전체 빌드와 단위·E2E 테스트가 포함된다. 서버 E2E는 현재 소스를 직접 실행하고 빌드된 화면 파일도 요청한다.

`npm run test:browser`는 모든 브라우저 테스트를 실행한다. xterm과 Ghostty만 검증할 때는 `npm run test:ime`을 실행한다. 두 명령에는 Chrome이 필요하며, `CHROME_PATH`로 경로를 지정할 수 있다. 브라우저 전체 검증을 실행했다면 개별 브라우저 테스트 결과도 재사용한다.

결과에는 실행한 명령, 종료 코드, 테스트 개수를 기록한다. 실패 시 관련 오류와 로그 경로를 남긴다.
