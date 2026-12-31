# Htools 작업 지침

- 의도하는 동작이 모호하면 해석을 공유하고 확인받는다.
- UI 변경은 먼저 승인받는다. 글로 설명하기 어려운 경우 그림을 요청한다.
- `blob/`, `/data/htools`, `.env*`의 내용을 출력하거나 커밋하지 않는다. 테스트는 임시 데이터를 쓴다. `dist/`는 빌드 결과다.
- 작업 내용은 `Development.md`의 최신 날짜에 기록한다. 정리 요청만으로 배포나 Git 작업을 추가하지 않는다.
- 운영 배포, Git 커밋·롤백·푸시·풀을 요청받을 때마다 메인 에이전트는 사용자 원문과 대상·제외 범위·필요한 경로와 메시지를 `htools-release`에 전달한다. 작업 판별과 실행은 배포 에이전트가 맡는다. 메인은 직접 실행하거나 임시 스크립트로 대신하지 않는다. 권한 문제나 실패 후 재시도도 같은 담당에게 맡긴다.
- 배포 시 `htools-release`에 스냅샷을 요청하고 `test-runner`의 검증 결과와 트리 ID를 다시 전달한다. 요청 순서대로 진행하며 검증 또는 실행이 실패하면 뒤 작업은 중단한다. 운영 이미지 복구와 Git 롤백은 서로 다른 작업이다.
- 서브에이전트가 맡은 일을 하지 못하면(권한 거부, 실행 불가, 중단, 범위 밖이라는 거절 등) 메인 에이전트가 대신 실행하거나 다른 방법으로 우회하지 않는다. 읽기만 하는 조사로 원인을 분석한 뒤 무엇이 왜 안 됐는지, 가능한 해결 방법과 추천안을 사용자에게 보고하고 결정을 기다린다. 결정이 나면 같은 담당에게 다시 맡긴다.
- 테스트가 실패하면 개발 중 검증(`npm run verify`, 기능 ID 지정)에서는 메인 에이전트가 원인을 찾아 고치고 다시 검증을 맡긴다. 전체 검증(`--all`)과 배포 전 검증(`--release`)에서는 고치지 않고 원인을 분석해 해결 방법과 추천안을 사용자에게 보고하고 결정을 기다린다.
- 코드는 `grep`으로 위치를 찾아 필요한 범위만 읽는다. 파일 전체나 긴 명령 출력을 그대로 출력하지 않는다.
- 코드를 고치면 `npm run verify`, 배포 전에는 `npm run verify -- --release`를 `test-runner`에게 맡긴다. 개별 검증과 권한을 높인 재실행도 `test-runner`가 맡는다. 테스트 범위는 스크립트가 정한다. 전체 검증(`--all`)은 사용자가 요청할 때만 한다. 함수나 API를 추가·삭제하면 `tests/feature-map.json`도 고친다. 결과 해석과 문서만 수정했을 때의 검증은 [검증 경로](docs/verification.md)를 따른다.

| 작업 | 먼저 볼 곳 |
| --- | --- |
| VSMM 메모 | `src/client/vsmm/`, `src/client/note-editor/`, `src/server/vsmm/` |
| VSsh 터미널·SFTP·WSL | `src/client/vssh/`, `src/client/sftp/`, `src/server/routes/vssh-routes.ts` |
| DBConn SQL | `src/client/dbconn/`, `src/server/routes/dbconn-routes.ts`, `src/shared/db/` |
| 로컬 브리지 | `src/agent/bridge.ts`. SSH·DB는 `useLocalBridge`로 서버 직접 연결과 분기한다. |

관련 파일을 수정할 때 [개발 규칙](docs/development.md), 배포나 Git 작업을 할 때 [운영 절차](docs/deployment.md)를 읽는다.
