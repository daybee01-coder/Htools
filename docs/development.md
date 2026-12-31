# Htools 개발 규칙

## 실행

- `npm install`로 의존성을 설치한다. 개발 환경은 Node.js 22.18 이상이며 운영 이미지는 Node.js 24다. 로컬 모듈은 사용자 PC에서 실행되므로 Node.js 20용으로 빌드한다.
- `npm run dev`는 화면을 빌드하고 감시 모드로 서버를 실행한다. 기본 포트는 3080, 데이터는 `./blob`이다. 개발 중 화면을 바꾸면 `npm run build:web`을 다시 실행한다.
- `npm run build`는 서버, 화면, 로컬 모듈을 모두 빌드한다. `npm start`는 빌드 결과를 실행한다.

## 진입점과 호환성

- 서버 진입점은 `src/server/index.ts`, HTTP·WebSocket 조립은 `app.ts`, 설정은 `config.ts`다. 인증과 암호화는 `auth/`, API는 `routes/`에 있다. 서버와 로컬 모듈이 공유하는 구현은 `src/shared/`에 있다.
- 로컬 모듈 CLI는 `src/agent/index.ts`, HTTP 서버는 `bridge.ts`다. 기본 주소는 `127.0.0.1:3081`이다. 사용자 PC에는 이전 버전이 남아 있을 수 있다. 기존 설치의 토큰이 있는 `~/.vshoon` 경로를 유지한다.
- 화면 진입점은 `src/client/main.ts`다. 각 기능의 이벤트는 해당 폴더의 `events.ts`에서 연결한다. 화면은 일반 TypeScript로 작성하고 BlockNote 편집기는 React로 작성한다.
- `src/client/core/`는 기능 폴더를 import하지 않는다. 기능 폴더 사이에 순환 import가 생기면 `layout/events.ts`에서 핸들러를 등록해 끊는다.
- 메모와 터미널이 함께 쓰는 분할 트리와 탭 이동은 `src/client/layout/pane-layout.ts`에 있다. 메모 탭과 창에서 공통으로 쓰는 저장 순서와 본문 전송은 `src/client/vsmm/note-save.ts`에 있다.
- 로컬 import에는 `.ts` 확장자를 쓴다. Node.js에서 TypeScript를 직접 실행하므로 `enum`, `namespace`, 생성자 매개변수 속성을 쓰지 않는다. `strictNullChecks`를 켜려면 기존 null 처리 동작부터 검증한다.
- `main.ts`는 `vssh/terminal-engine.ts`를 가장 먼저 import한다. CSS 적용 순서는 `src/client/styles/index.css`의 `@import` 순서를 따른다.
- HTML의 정적 자산 버전과 서비스 워커 캐시 이름은 `scripts/build.mjs`에서 생성한다.
- `package.json`의 `overrides`는 BlockNote 의존성을 고정한다. 같은 패키지를 직접 의존성에도 적을 때 버전 문자열을 맞춘다. 버전이 어긋나면 `npm ci`가 실패하거나 `@tiptap/core` 중복으로 편집기가 깨질 수 있다.
- 메모 형식(`.vsmm`, `.vsmm-meta.json`)이나 암호화 파일 형식을 변경하면 기존 파일을 읽는 경로도 제공한다. 데이터는 서버의 blob에 파일로 저장한다.

빌드 결과는 `dist/server/`, `dist/shared/`, `dist/public/`, `dist/agent/htools-agent.cjs`에 생성된다.
