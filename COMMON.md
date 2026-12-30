# Htools 웹기반 업무 도구이다

## 지침
 + 존댓말을한다
 + 테스트는 테스트 에이전트(test-runner)에게 일임한다
 + UI 변경은 사전에 물어보고 진행하며 임의로 변경하지않는다
 + UI 변경 시 글로 설명들었을때 이해하기 어려우면 그림을 달라고 요청한다
 + 작업 내용은 Development.md에 기록한다
 + 의도하는 동작이 모호하면 이해한 내용에대해서 설명하고 피드백을 받는다

## git 
 + repo : https://github.com/daybee01-coder/Htools
 + 별다른 얘기가 없으면 정리해달라고 요청 시 커밋 후 푸시를 진행
 + 정리 시 Development.md에 기록된 해당 일자의 내용을 기반으로 요약해서 코멘트 입력

## Htools 설명
 + ssh, 블랙노트기반의 메모, sftp, db커넥션 연결 도구 로 구성되어있다
 + ssh, sftp, db커넥션은 별도의 로컬 모듈과 통신하여 로컬 네트워크망을 사용할수있다
 + 블랙노트는 운영서버 blob에 메모를 저장하여 어디서든 내용을 수정 및 열람이 가능하다
 + 웹 기반 프로젝트이며 타입스크립트 기반의 프로젝트이다
 + 서버, 로컬 모듈, 화면이 모두 TypeScript이다. 화면은 프레임워크 없는 TypeScript이고, 블랙노트 편집기만 React이다
 + 별도 DB 서버 없이 모든 데이터를 blob 폴더에 파일로 저장한다
 + `/project/vsHoon/htools`에서 2026-12-30에 분리했다. 이후 작업은 이 저장소에서만 한다. vsHoon과의 연동 코드는 같은 날 제거했다

### 용어
 + VSMM: 메모. 편집기는 블랙노트(BlockNote)이다
 + VSsh: SSH 터미널 + SFTP. WSL 세션도 포함한다
 + DBConn: MySQL / MariaDB / PostgreSQL / Oracle SQL 클라이언트
 + 로컬 모듈(로컬 브리지, 에이전트): 사용자 PC의 `127.0.0.1:3081`에서 실행되는 `src/agent/`. "내 PC에서 연결"(`useLocalBridge`)을 켠 SSH·DB 접속과 WSL, 로컬 파일이 이 경로를 쓴다. 끄면 서버가 직접 접속한다

## 폴더 구조
 + `src/server/`: HTTP·WebSocket 서버. 진입점 `index.ts`, 서버 조립 `app.ts`, 설정 `config.ts`
   - `routes/`: API 경로별 처리. `http/`: 요청·응답 공통
   - `auth/`: 접근 권한, 세션, 접속정보 암호화(`crypto-vault.ts`)
   - `vsmm/`: 메모 저장과 템플릿 변환. `vssh/`: SSH·SFTP. `dbconn/`: DB 접속정보와 SQL 파일
 + `src/agent/`: 로컬 모듈. CLI는 `index.ts`, HTTP 서버는 `bridge.ts`
 + `src/shared/`: 서버와 로컬 모듈이 함께 쓰는 DB·SSH 코드(`db/`, `ssh/`)와 이미지 크기 규칙(`note-image/`)
 + `src/client/`: 화면. 진입점 `main.ts`, 서비스 워커 `service-worker.ts`
   - `core/`(상태, API), `ui/`(모달, 메뉴), `layout/`, `auth/`, `settings/`
   - `vsmm/`, `vssh/`, `sftp/`, `dbconn/`: 기능별 화면. 이벤트 연결은 각 폴더의 `events.ts`
   - `note-editor/`: 블랙노트 편집기(React)와 메모 알림
   - `styles/`: CSS. `index.css`의 `@import` 순서가 적용 순서이므로 바꾸지 않는다
 + `public/`: 빌드하지 않는 파일. `index.html`, `manifest.webmanifest`, 아이콘
 + `tests/`: `server/`, `agent/`, `client/`는 단위·E2E, `browser/`는 Chrome이 필요한 터미널 입력 테스트
 + `dist/`: 빌드 결과. 직접 수정하거나 커밋하지 않는다
   - `dist/server/`, `dist/shared/`: `tsc` 결과. `dist/public/`: 화면. `dist/agent/htools-agent.cjs`: 로컬 모듈

## 개발 명령
 + `npm install`: 의존성 설치. 개발에는 Node.js 22.18 이상이 필요하다(TypeScript를 바로 실행한다). 운영 이미지는 Node.js 20이다
 + `npm run dev`: 화면을 한 번 빌드하고 개발 서버를 실행한다. 기본 포트 3080, 데이터는 `./blob`. 서버 코드는 저장하면 다시 시작한다
 + `npm run build:web`: 화면과 로컬 모듈만 빌드. 개발 서버 실행 중 화면을 고치면 이 명령을 실행하고 새로 고친다
 + `npm run build`: 서버까지 전체 빌드. `npm start`는 빌드 결과를 실행한다
 + `npm run typecheck`: 타입 검사
 + `npm test`: 빌드 후 단위·E2E 테스트
 + `npm run test:ime`: 터미널 한글 입력 테스트. Chrome 경로는 `CHROME_PATH`로 지정할 수 있다
 + 테스트는 `test-runner` 에이전트가 실행한다. 패키지 설치와 배포는 이 에이전트에게 맡기지 않는다

## 수정 시 주의
 + 화면 파일을 바꾸면 `public/index.html`의 `?v=` 번호와 `src/client/service-worker.ts`의 `CACHE_NAME`을 올린다. 서비스 워커의 `?v=`는 `index.html`과 같게 맞춘다. 올리지 않으면 이전 화면이 캐시로 남는다
 + 로컬 import에는 `.ts` 확장자를 쓴다. `enum`, `namespace`, 생성자 매개변수 속성은 Node.js가 바로 실행하지 못하므로 쓰지 않는다
 + `strictNullChecks`는 꺼져 있다. JavaScript에서 옮기면서 동작을 바꾸지 않으려고 미룬 것이다. 켜려면 null 처리 로직을 고쳐야 한다
 + `src/client/main.ts`는 `vssh/terminal-engine.ts`를 가장 먼저 import해야 한다
 + `package.json`의 `overrides`는 블랙노트 의존성 버전을 고정한다. 임의로 지우면 `@tiptap/core`가 중복 설치되어 편집기가 깨질 수 있다. 같은 패키지를 직접 의존성에도 적을 때는 버전 표기를 똑같이 맞춘다. 다르면 Docker 빌드의 `npm ci`가 실패한다
 + 메모 형식(`.vsmm`, `.vsmm-meta.json`)과 암호화 파일 형식을 바꾸면 저장된 데이터를 읽지 못한다. 바꿀 때는 기존 파일을 읽는 방법을 함께 만든다
 + 로컬 모듈은 사용자 PC에 설치된 이전 버전이 계속 쓰일 수 있다. 설정 폴더 `~/.vshoon`도 기존 설치의 토큰이 있어 이름을 유지한다
 + `blob/`, `/data/htools`, `.env*`에는 메모와 접속정보가 있다. 커밋하거나 내용을 출력하지 않는다
 + 자동 테스트에는 임시 blob 폴더를 쓴다. 운영 데이터 `/data/htools`로 테스트하지 않는다

## 배포
 + 이미지: `ghcr.io/daybee01-coder/htools:latest`
 + 운영 위치: `/app/Htools`(`docker-compose.yml`, `.env.production`), 포트 3030, 데이터 `/data/htools`
 + 저장소의 `docker-compose.yml`도 같은 컨테이너 이름, 포트, 데이터 경로를 쓴다. 로컬 테스트용으로 실행하지 않는다
 + 기능 변경은 검증을 통과한 뒤 아래 순서로 운영에 반영한다
   1. `npm run typecheck`와 `npm test` 통과 확인 (`npm test`가 빌드를 포함한다)
   2. `docker build -t ghcr.io/daybee01-coder/htools:latest .`
   3. `docker push ghcr.io/daybee01-coder/htools:latest`
   4. `cd /app/Htools && docker compose pull && docker compose up -d`
   5. `curl -fsS http://127.0.0.1:3030/api/health` 응답 확인
 + Git 푸시는 배포와 별개이며 위 git 지침을 따른다
