# Htools 작업 지침

- 의도하는 동작이 모호하면 해석을 공유하고 확인받는다.
- UI 변경은 먼저 승인받는다. 글로 설명하기 어려운 경우 그림을 요청한다.
- `blob/`, `/data/htools`, `.env*`의 내용을 출력하거나 커밋하지 않는다. 테스트는 임시 데이터를 쓴다. `dist/`는 빌드 결과다.
- 작업 내용은 `Development.md`의 최신 날짜에 기록한다. 정리 요청 시 해당 날짜 기록을 요약해 커밋하고 푸시한다.
- 코드는 `grep`으로 위치를 찾아 필요한 범위만 읽는다. 파일 전체나 긴 명령 출력을 그대로 출력하지 않는다.
- [검증 경로](docs/verification.md)에 따라 개발 중에는 변경된 소분류를, 배포 전에는 영향받는 중분류를 검증한다. 공통 모듈을 쓰는 기능도 포함해 범위를 정하고 실행 명령만 `test-runner`에게 전달한다. 전체 검증은 사용자가 요청할 때만 한다. 문서만 수정했으면 직접 검증한다.

| 작업 | 먼저 볼 곳 |
| --- | --- |
| VSMM 메모 | `src/client/vsmm/`, `src/client/note-editor/`, `src/server/vsmm/` |
| VSsh 터미널·SFTP·WSL | `src/client/vssh/`, `src/client/sftp/`, `src/server/routes/vssh-routes.ts` |
| DBConn SQL | `src/client/dbconn/`, `src/server/routes/dbconn-routes.ts`, `src/shared/db/` |
| 로컬 브리지 | `src/agent/bridge.ts`. SSH·DB는 `useLocalBridge`로 서버 직접 연결과 분기한다. |

관련 파일을 수정할 때 [개발 규칙](docs/development.md), 배포할 때 [운영 절차](docs/deployment.md)를 읽는다.
