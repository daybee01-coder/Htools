# Htools 테스트 분류 초안 (검토용)

2026-12-31 작성한 조사 기록이다. 분류와 자동 선택은 [검증 경로](verification.md)에 적용했으며, 현재 기준은 `tests/feature-map.json`이다. 이 문서의 표와 함수 목록은 더 이상 갱신하지 않는다.

## 1. 결과 요약

`src/`의 TypeScript 코드와 `scripts/`를 대분류 5개, 중분류 28개, 소분류 101개로 나눴다. 이름 있는 함수 1070개와 API 112개를 소분류 하나에만 배정했고, 빠지거나 겹친 것이 없음을 스크립트로 확인했다.

| 대분류 | 중분류 | 소분류 | 실행된 함수 | 실행된 API | 테스트 없음 | 일부만 있음 |
| --- | --- | --- | --- | --- | --- | --- |
| 공통 | 6 | 23 | 97/122 | 7/9 | 8 | 12 |
| VSMM | 8 | 26 | 210/382 | 7/17 | 6 | 15 |
| VSsh | 5 | 22 | 79/265 | 7/21 | 11 | 9 |
| DBConn | 5 | 19 | 154/242 | 11/23 | 5 | 12 |
| 로컬 브리지 | 4 | 11 | 35/59 | 18/42 | 3 | 8 |
| 합계 | 28 | 101 | 575/1070 | 50/112 | 33 | 56 |

- **실행됨은 검증됨이 아니다.** 테스트 중 한 번이라도 호출됐다는 뜻이며 결과를 확인했는지는 알 수 없다. 반대로 실행되지 않은 함수는 확실히 검증되지 않았다.
- 테스트의 있음·일부·없음은 테스트 이름과 실행 기록을 보고 판단했으므로 옮기기 전에 한 번 더 확인해야 한다. `＋`는 새로 만들어야 하는 케이스다. 전체 284개 중 168개다.
- 이름 없는 콜백은 따로 세지 않고, 그 콜백이 들어 있는 함수의 케이스로 다룬다. CSS와 타입 선언은 함수가 없어 제외했다. 모양은 화면을 보고 확인한다.

## 2. 조사 중 발견한 버그

원인이 되는 동작은 임시 데이터로 재현했고, 확인하지 못한 부분은 항목마다 적었다. 코드는 고치지 않았다.

1. **읽기 전용 DB 연결에서 변경 구문이 차단되지 않는다 (D4-1).** `src/shared/db/sql-text.ts`의 `isDestructiveOrWriteSql`은 문장의 첫 단어만 본다. `WITH d AS (DELETE …) SELECT …`, `WITH … UPDATE …`, `EXPLAIN ANALYZE DELETE …`, `SELECT … INTO …`, `DO $$ … $$`, `COPY … FROM`이 모두 통과한다. DB 세션을 읽기 전용으로 여는 처리도 없다. 판정 함수의 결과까지 확인했고 실제 DB에서 실행하지는 않았다.
2. **부모 메모를 지운 뒤 열려 있던 하위 메모가 되살아날 수 있다 (N1-4).** `src/client/vsmm/note-tabs.ts`의 `deleteVsmmNote`는 ID가 `부모ID/`로 시작하는 탭과 창을 닫는데, 실제 하위 메모의 ID는 그렇게 시작하지 않는다. 남은 탭에서 저장하면 서버가 지운 파일을 다시 만든다. 서버의 재생성은 재현했고, 탭이 남는 것은 코드로 확인했다.

## 3. 테스트 방식

| 기호 | 방식 | 쓰는 곳 |
| --- | --- | --- |
| U | 단위 | 입력과 출력만 있는 계산. 가장 빠르므로 가능하면 먼저 쓴다. |
| S | 저장소 | 임시 폴더에 실제로 쓰고 다시 읽는다. |
| A | API | 임시 폴더로 서버나 브리지를 띄우고 HTTP·WebSocket으로 확인한다. |
| B | 브라우저 | 가짜 API 응답으로 화면 조작과 보낸 요청을 확인한다. |
| L | 로컬 연결 | 테스트 안에서 SSH·SFTP 서버(이미 설치된 `ssh2`의 서버 기능)나 에이전트를 띄운다. Docker가 필요 없다. |
| E | 실제 DB | 일회용 PostgreSQL·MySQL. 관련 코드가 바뀌었을 때만 실행한다. Oracle은 접속할 환경이 있을 때만 확인한다. |
| M | 수동 | 실제 WSL, 앱 설치처럼 자동화하기 어려운 것. 확인하지 않았으면 미검증으로 보고한다. |

작성 규칙:

- 테스트 이름 앞에 소분류 ID를 붙인다. 예: `[N2-2] 하위 메모 아래로는 옮기지 않는다`. `node --test --test-name-pattern='\[N2-2\]'`로 소분류만, `'\[N2-'`로 중분류만 고를 수 있다.
- 여러 기능을 한 테스트에 담은 `server.test.mjs`와 `bridge.test.mjs`는 소분류별로 나눈다. 지금은 일부만 골라 실행할 수 없다.
- 케이스마다 정상 결과를 확인한다. 삭제, 암호, 쓰기 차단은 거부되는 경우도 확인한다.

## 4. 토큰을 줄이면서 누락을 막는 방법 (제안)

지금은 에이전트가 문서를 읽고 범위를 판단하므로 토큰이 들고 실수할 수 있다. 이 판단을 스크립트로 옮긴다.

1. 소분류 ID마다 관련 함수와 테스트를 적은 `tests/feature-map.json`을 둔다. 5장의 목록으로 만들 수 있다.
2. `npm run verify`가 바뀐 함수를 찾아 소분류를 고르고 해당 테스트만 실행한다. 배포 전에는 `npm run verify -- --release`로 중분류까지 넓힌다. 공용 함수는 호출하는 쪽의 소분류도 포함한다.
3. 출력은 `N2-2 통과 4`처럼 소분류마다 한 줄로 하고, 실패했을 때만 오류를 보여준다. 테스트가 없는 소분류는 `미검증`으로 표시한다.
4. 분류되지 않은 함수나 API가 있으면 실패시킨다. 새 기능을 만들고 분류를 빠뜨리는 일을 막는다.

에이전트는 명령 하나를 실행하고 몇 줄만 읽으면 된다.

## 5. 먼저 만들 테스트

우선순위가 `상`이면서 테스트가 전혀 없는 소분류는 14개다. 아래 순서를 권한다.

1. **버그 두 건의 재현 테스트와 수정**: D4-1, N1-4
2. **데이터를 잃거나 접속 정보가 깨질 수 있는 것**: N2-2 계층 이동, C1-3 마스터 암호 변경, N1-6 외부 변경 감지
3. **SSH·SFTP**: 로컬 SSH 서버 하나로 T2-1, T2-2, T5-1~T5-4, B2-2, B3-4, B3-5를 함께 확인할 수 있어 효과가 가장 크다.
4. **실제 화면과 편집기**: N5-1 블록 편집기, D5-2 복사·내보내기, C3-2 서비스 워커
5. **실제 DB**: D2-2 카탈로그·컬럼 조회, D4-2 조회·변경 실행

## 6. 기능 분류표

### 공통 — 메뉴에 속하지 않는 로그인, 화면 틀, 설정, 서버 기반

#### C1 인증·보안

| ID | 소분류 | 확인할 결과 | 방식 | 현재 테스트 | 우선순위 |
| --- | --- | --- | --- | --- | --- |
| C1-1 | 최초 암호 설정·잠금 해제 | 최초 암호를 설정하면 로그인된다<br>틀린 암호로는 저장 자료를 풀 수 없다<br>＋잠근 뒤 올바른 암호를 API로 보내면 다시 열린다<br>＋틀린 암호를 API로 보내면 거부하고 세션을 만들지 않는다 | A, B | 일부: server, auth-session, crypto-vault | 상 |
| C1-2 | 잠금 | 잠그면 이후 API가 401을 받는다<br>＋잠그면 열려 있던 SSH 터미널이 모두 종료된다<br>＋화면의 잠금 버튼으로 로그인 화면이 나온다 | A, B | 일부: server, auth-session | 상 |
| C1-3 | 마스터 암호 변경 | ＋바꾼 뒤 새 암호로만 열리고 SSH·DB 접속 정보가 그대로 읽힌다<br>＋현재 암호가 틀리거나 새 암호가 4자 미만이면 아무것도 바뀌지 않는다<br>＋이미 로그인한 다른 세션도 계속 자료를 읽는다 | S, A, B | 없음: crypto-vault | 상 |
| C1-4 | 암호화 저장 | 접속 정보를 디스크에 암호문으로 쓴다<br>＋저장 도중 실패해도 이전 파일이 남는다 | S | 일부: crypto-vault | 상 |
| C1-5 | 세션·쿠키 | 세션 없이 메뉴 API를 부르면 401<br>세션이 만료되면 로그인 화면이 나온다<br>＋만료된 토큰은 정리되고 다시 쓸 수 없다 | U, A | 일부: server, auth-session | 상 |
| C1-6 | Cloudflare Access 자동 해제 | 한 번 해제한 뒤에는 재시작해도 암호를 다시 묻지 않는다<br>＋Access 토큰이 없거나 깨졌으면 암호를 요구한다 | A | 일부: server | 중 |

#### C2 화면 틀

| ID | 소분류 | 확인할 결과 | 방식 | 현재 테스트 | 우선순위 |
| --- | --- | --- | --- | --- | --- |
| C2-1 | 메뉴 전환·사이드바·하단 패널 | 메뉴를 바꾸면 해당 화면만 보인다<br>＋사이드바·하단 패널을 버튼과 Ctrl+B·Ctrl+J로 여닫는다<br>＋모바일 서랍 메뉴를 여닫는다 | B | 일부: auth-session, vsmm-floating-windows | 중 |
| C2-2 | 전역 이벤트·단축키 | ＋Esc는 우클릭 메뉴를 먼저, 다음에 대화상자를 닫는다<br>＋입력란에 포커스가 있으면 Delete·F2가 메모나 파일을 건드리지 않는다<br>＋메뉴별 단축키(F2, Delete, F5, Ctrl+C·X·V·D·A)는 포커스가 있는 목록에만 적용된다 | B | 없음: auth-session | 중 |
| C2-3 | 영역 크기 조절 | ＋분할선을 끌면 크기가 바뀌고 더블클릭하면 기본 크기로 돌아온다 | B | 없음 | 하 |
| C2-4 | 밝은·어두운 테마 | ＋테마를 바꾸면 화면, 터미널, 메모 편집기에 함께 적용되고 새로고침해도 유지된다 | B | 없음: auth-session | 하 |
| C2-5 | 대화상자 | 확인 대화상자의 결과에 따라 동작한다<br>＋취소·닫기는 아무것도 바꾸지 않는다<br>＋세 갈래 선택과 이름 입력 대화상자가 선택한 값을 돌려준다<br>＋바깥을 눌러도 닫히지 않는다 | B | 일부: dbconn-tree, vsmm-workspace | 중 |
| C2-6 | 우클릭 메뉴·알림 문구·아이콘 | 메뉴 항목을 누르면 해당 동작을 하고 닫힌다<br>오류를 화면에 알린다 | B | 있음: dbconn-tree, vsmm-workspace, vsmm-floating-windows | - |
| C2-7 | 클립보드·DOM·API 호출 도우미 | 복사한 내용이 클립보드에 들어간다<br>API가 401이면 로그인 화면으로 보낸다<br>＋클립보드 읽기가 막히면 오류 없이 빈 값으로 처리한다 | B | 일부: dbconn-tree, auth-session | 중 |
| C2-8 | 공용 탭 배치 계산 | 같은 칸과 다른 칸 사이로 탭을 옮긴다<br>가로·세로로 나누고 빈 칸을 합친다<br>놓는 위치를 다섯 영역으로 구분한다 | U | 있음: pane-layout | - |

#### C3 PWA

| ID | 소분류 | 확인할 결과 | 방식 | 현재 테스트 | 우선순위 |
| --- | --- | --- | --- | --- | --- |
| C3-1 | 앱 설치 안내 | ＋설치 가능할 때만 버튼이 보인다<br>＋iOS와 HTTP 접속에는 안내를 보여준다<br>실제 설치는 수동 확인 | B, M | 일부: auth-session | 하 |
| C3-2 | 서비스 워커 | ＋새 버전을 배포하면 이전 캐시를 지우고 새 화면을 쓴다<br>＋서버가 끊기면 캐시로 화면을 띄우고 API는 캐시하지 않는다<br>＋브라우저 알림을 누르면 메모를 열고, 미루기에 실패하면 메모를 연다 | B | 없음 | 상 |

#### C4 설정

| ID | 소분류 | 확인할 결과 | 방식 | 현재 테스트 | 우선순위 |
| --- | --- | --- | --- | --- | --- |
| C4-1 | 서버 정보·설정 화면 | ＋서버 정보를 보여준다<br>＋로컬 브리지 주소와 토큰을 저장한다<br>＋터미널 마우스 허용을 바꾼다<br>＋암호 변경 결과를 알린다 | B | 없음: server, auth-session | 하 |
| C4-2 | SQL 파일 정리 화면 | ＋빈 파일, 7일·30일 지난 파일, 선택한 파일, 전체를 고른 범위만 지운다<br>＋확인을 취소하면 지우지 않는다 | B | 없음: auth-session | 중 |

#### C5 서버 기반

| ID | 소분류 | 확인할 결과 | 방식 | 현재 테스트 | 우선순위 |
| --- | --- | --- | --- | --- | --- |
| C5-1 | 서버 시작·라우팅·정적 파일 | 화면 파일과 아이콘을 올바른 형식으로 보낸다<br>상태 확인 API가 응답한다<br>다른 사이트에 화면을 끼워 넣지 못하게 한다<br>＋공개 폴더 밖의 경로를 요청하면 거부한다 | A | 일부: server | 중 |
| C5-2 | 요청·응답 처리 | JSON 요청과 오류 응답을 처리한다<br>＋잘못된 JSON과 크기 제한 초과를 거부한다 | A | 일부: server | 중 |
| C5-3 | 환경 설정 | 기본 포트와 저장 폴더를 정하고 설정값으로 바꾼다 | U | 있음: server | - |

#### C6 빌드·배포

| ID | 소분류 | 확인할 결과 | 방식 | 현재 테스트 | 우선순위 |
| --- | --- | --- | --- | --- | --- |
| C6-1 | 빌드 | 빌드한 청크와 편집기 파일을 서버가 제공한다<br>＋파일이 바뀌면 서비스 워커의 캐시 이름도 바뀐다 | A | 일부: server | 중 |
| C6-2 | 배포 스크립트 | 배포 때마다 트리 ID, 실행 이미지, 상태 확인을 스크립트가 검사한다<br>＋트리가 다르거나 지정하지 않은 변경이 있으면 중단한다(임시 저장소에서 확인) | M | 없음 | 중 |

### VSMM — 메모

#### N1 메모 관리

| ID | 소분류 | 확인할 결과 | 방식 | 현재 테스트 | 우선순위 |
| --- | --- | --- | --- | --- | --- |
| N1-1 | 메모 생성 | 이름과 형식을 정해 만든다<br>같은 위치에 같은 이름·형식은 거부한다<br>＋트리에서 이름을 입력해 만든다<br>＋Esc로 취소하면 만들지 않는다 | S, A, B | 일부: vsmm-store | 상 |
| N1-2 | 본문 읽기·저장 | 저장한 본문을 그대로 읽는다<br>이전 버전 기준의 저장은 충돌로 거부한다<br>이전 저장이 늦어도 최신 본문을 덮어쓰지 않는다<br>저장에 실패하면 닫지 않고 알린다 | S, A, B | 있음: vsmm-store, server, vsmm-workspace, vsmm-floating-windows | - |
| N1-3 | 이름·형식 변경 | 이름을 바꿔도 본문이 유지된다<br>형식을 바꾸면 열린 편집기도 바뀐다<br>같은 이름이 있으면 거부한다<br>＋API로 바꾼다<br>＋탭으로 열린 메모의 이름을 바꾸면 탭 제목도 바뀐다 | S, A, B | 일부: vsmm-store, vsmm-floating-windows | 상 |
| N1-4 | 메모 삭제 | 하위 메모까지 삭제한다<br>＋확인을 취소하면 지우지 않는다<br>＋삭제한 메모와 하위 메모의 탭·창이 모두 닫힌다(현재 버그) | S, A, B | 일부: vsmm-store | 상 |
| N1-5 | 복제·복사·붙여넣기 | 복제하면 “복사본”을 만든다<br>＋이름이 겹치면 번호를 붙인다<br>＋잘라내어 붙이면 이동하고, 복사해 붙이면 복제한다<br>＋본문과 노트 링크를 클립보드에 복사한다 | A, B | 일부: server | 중 |
| N1-6 | 외부 변경 감지 | 밖에서 저장한 내용은 변경이 없는 창에만 반영한다<br>＋탭에 돌아왔을 때 서버 내용이 다르면 편집 중인 내용을 잃지 않고 선택하게 한다 | B | 일부: vsmm-floating-windows | 상 |

#### N2 메모 트리

| ID | 소분류 | 확인할 결과 | 방식 | 현재 테스트 | 우선순위 |
| --- | --- | --- | --- | --- | --- |
| N2-1 | 트리 표시·정렬·검색 | 계층과 순서를 유지해 보여준다<br>＋이름 안의 숫자를 크기순으로 정렬한다<br>＋검색하면 일치한 메모와 상위 메모만 보인다 | S, B | 일부: vsmm-store, vsmm-workspace | 중 |
| N2-2 | 계층 이동 | ＋다른 메모 아래와 최상위로 옮기면 맨 뒤에 놓인다<br>＋자기 자신과 하위 메모 아래로는 옮기지 않는다<br>＋옮길 위치에 같은 이름이 있으면 하나도 옮기지 않는다<br>＋트리에서 끌어 옮긴다 | S, A, B | 없음 | 상 |
| N2-3 | 즐겨찾기 | 정한 순서를 유지한다<br>없는 메모는 거부한다<br>＋별표와 메뉴, 끌기로 고정하고 순서를 바꾼다 | S, A, B | 일부: vsmm-store | 중 |
| N2-4 | 트리 메뉴·화면 연결 | 형식 변경 메뉴가 동작한다<br>＋나머지 메뉴 항목과 새 메모·새로고침·정렬 버튼이 각각 맞는 동작을 한다 | B | 일부: vsmm-floating-windows | 중 |

#### N3 탭·분할

| ID | 소분류 | 확인할 결과 | 방식 | 현재 테스트 | 우선순위 |
| --- | --- | --- | --- | --- | --- |
| N3-1 | 탭 열기·닫기·전환 | 열고 전환하고 닫는다<br>닫기 전에 저장한다<br>포커스가 없는 칸에서도 한 번에 동작한다 | B | 있음: vsmm-workspace | - |
| N3-2 | 탭 끌기·분할 | 끌어 순서와 칸을 바꾼다<br>가장자리에 놓으면 나눈다<br>분할 비율을 15~85%에서 조절한다 | B | 있음: vsmm-workspace, pane-layout | - |

#### N4 창

| ID | 소분류 | 확인할 결과 | 방식 | 현재 테스트 | 우선순위 |
| --- | --- | --- | --- | --- | --- |
| N4-1 | 창 열기·닫기·포커스 | 열린 메모는 다시 만들지 않고 앞으로 가져온다<br>닫기 전에 저장한다<br>탭과 창 사이를 오간다 | B | 있음: vsmm-floating-windows | - |
| N4-2 | 창 이동·크기·최대화 | 영역 안에서만 움직이고 최소 크기를 지킨다<br>최대화와 복원이 동작한다 | B | 있음: vsmm-floating-windows | - |
| N4-3 | 창 정렬 | ＋계단식·바둑판식 정렬과 모두 최소화가 동작한다 | B | 없음 | 하 |

#### N5 편집기

| ID | 소분류 | 확인할 결과 | 방식 | 현재 테스트 | 우선순위 |
| --- | --- | --- | --- | --- | --- |
| N5-1 | 블록 편집기 입력·저장 형식 | ＋실제 편집기에서 입력한 본문을 저장하고 다시 열면 같다<br>＋/ 메뉴로 블록을 넣는다<br>＋변경이 없으면 저장하지 않는다 | B | 없음 | 상 |
| N5-2 | 노트 링크 | 링크를 골라 넣고 눌러 이동한다<br>＋실제 편집기 안에서 넣은 링크가 저장된다 | B | 일부: vsmm-workspace, vsmm-floating-windows | 중 |
| N5-3 | 이미지 넣기 | 이미지를 올리고 다시 읽는다<br>이미지가 아니거나 폴더 밖 경로면 거부한다<br>＋붙여넣기·끌기·파일 선택으로 넣는다 | A, B | 일부: server | 중 |
| N5-4 | 이미지 크기·표시 | ＋크기를 바꾸면 저장 후에도 유지된다<br>＋크기 한도를 넘지 않는다 | B | 없음 | 하 |
| N5-5 | Markdown·텍스트 변환 저장 | 이미지 위치를 지키며 Markdown과 텍스트로 바꾼다<br>할 일 목록을 읽고 쓴다<br>＋표·목록·코드 블록을 바꿔도 내용이 남는다 | U | 일부: vsmm-store | 상 |

#### N6 미리 알림

| ID | 소분류 | 확인할 결과 | 방식 | 현재 테스트 | 우선순위 |
| --- | --- | --- | --- | --- | --- |
| N6-1 | 알림 일정 저장 | 지난 일정을 보존한다<br>알림을 저장하기 전에 본문부터 저장한다<br>＋API로 조회·저장한다 | S, A, B | 일부: vsmm-store, vsmm-floating-windows | 상 |
| N6-2 | 알림 발송·미루기 | 알림마다 한 번만 보낸다<br>1시간 미뤄도 원래 일정은 바뀌지 않는다<br>＋때가 되면 알림 카드가 나오고 미루기·열기·닫기가 동작한다<br>＋삭제된 메모의 알림은 안내만 한다 | S, A, B | 일부: vsmm-store | 상 |
| N6-3 | 날짜·시간 입력 | ＋직접 입력, 휠, 달력으로 일정을 고친다<br>＋없는 날짜는 올바른 날짜로 맞춘다 | U, B | 없음 | 중 |

#### N7 템플릿 변환

| ID | 소분류 | 확인할 결과 | 방식 | 현재 테스트 | 우선순위 |
| --- | --- | --- | --- | --- | --- |
| N7-1 | 형식 변환 | Markdown·HTML·텍스트·JSON·유니코드 사이를 바꾼다<br>＋표와 중첩 목록, HTML→텍스트, JSON→텍스트를 바꾼다<br>＋미리보기에 스크립트가 실행되지 않는다 | U, A | 일부: server | 중 |
| N7-2 | 변환 화면 | ＋형식을 고르면 결과가 바뀐다<br>＋바꾸기·복사·메모로 저장·지우기가 동작한다 | B | 없음 | 하 |

#### N8 메모 저장소

| ID | 소분류 | 확인할 결과 | 방식 | 현재 테스트 | 우선순위 |
| --- | --- | --- | --- | --- | --- |
| N8-1 | 파일·메타 정보 관리 | 메모 폴더의 파일과 메타 정보를 맞춘다<br>＋폴더 밖 경로의 메모 ID를 거부한다<br>＋메타 파일이 깨져도 메모 파일을 잃지 않는다<br>＋동시에 쓰는 요청을 순서대로 처리한다 | S | 일부: vsmm-store | 상 |

### VSsh — SSH·WSL 터미널과 파일

#### T1 연결 프로필

| ID | 소분류 | 확인할 결과 | 방식 | 현재 테스트 | 우선순위 |
| --- | --- | --- | --- | --- | --- |
| T1-1 | 세션 등록·수정·삭제 | 접속 정보를 암호화해 저장하고 목록에서는 암호를 숨긴다<br>＋암호를 비워 두고 수정하면 기존 암호를 유지한다<br>＋삭제한다<br>＋입력 화면에서 연결 종류와 인증 방식에 맞는 칸만 보인다 | A, B | 일부: server | 상 |
| T1-2 | 폴더 관리 | 폴더를 만들고 옮긴다<br>자기 하위 폴더로는 옮기지 못한다<br>＋이름을 바꾼다<br>＋폴더를 지우면 안의 폴더와 세션도 지워지므로 먼저 확인을 받는다 | A, B | 일부: server | 상 |
| T1-3 | 세션 트리·메뉴 | 목록을 보여준다<br>＋검색하면 일치한 세션만 보인다<br>＋복사·잘라내기·붙여넣기가 동작한다<br>＋더블클릭과 Enter로 연결한다 | A, B | 일부: server | 중 |

#### T2 터미널 연결

| ID | 소분류 | 확인할 결과 | 방식 | 현재 테스트 | 우선순위 |
| --- | --- | --- | --- | --- | --- |
| T2-1 | 서버 직접 SSH 연결 | ＋암호, 키, 대화형 인증으로 접속해 명령 결과를 받는다<br>＋암호가 틀리면 오류를 보여준다<br>＋한글이 나뉘어 와도 깨지지 않는다 | L, B | 없음 | 상 |
| T2-2 | 연결 유지·재접속 | ＋새로고침해도 같은 셸에 다시 붙고 이전 출력을 보여준다<br>＋다시 연결을 누르면 기존 연결을 끊고 새로 잇는다<br>＋오래 떨어져 있던 연결은 종료된다<br>＋크기 제한을 넘은 이전 출력은 오래된 것부터 버린다 | L, B | 없음 | 상 |
| T2-3 | 연결 목록·종료 | 열린 터미널 목록을 보여준다<br>＋하나 또는 전체를 종료한다 | A, L | 일부: server | 중 |
| T2-4 | WSL 연결 | ＋설치된 배포판을 골라 연결한다<br>＋브리지가 꺼져 있으면 설치 안내를 보여준다<br>실제 WSL은 Windows에서 수동 확인 | B, M | 없음 | 중 |
| T2-5 | 브리지 경유 연결 설정 | ＋세션과 DB의 브리지 사용 여부에 따라 연결 경로가 갈린다<br>＋토큰이 틀리면 안내한다 | B | 없음: auth-session | 중 |

#### T3 터미널 작업 공간

| ID | 소분류 | 확인할 결과 | 방식 | 현재 테스트 | 우선순위 |
| --- | --- | --- | --- | --- | --- |
| T3-1 | 탭 열기·닫기·메뉴 | 마지막 SSH 탭을 닫아도 DB 연결은 유지된다<br>＋탭을 전환해도 출력이 남는다<br>＋메뉴의 분할·다시 연결·닫기가 동작한다 | B | 일부: auth-session | 상 |
| T3-2 | 탭 끌기·분할 | 배치 계산은 공용 탭 배치에서 확인한다<br>＋화면에서 끌어 옮기고 나누면 터미널 크기도 맞춰진다 | U, B | 일부: pane-layout | 중 |
| T3-3 | 글꼴·색상 | ＋테마를 바꾸면 열린 터미널에 바로 적용된다 | B | 없음: xterm | 하 |

#### T4 터미널 입력

| ID | 소분류 | 확인할 결과 | 방식 | 현재 테스트 | 우선순위 |
| --- | --- | --- | --- | --- | --- |
| T4-1 | 한글 입력 | 음절을 한 번만 보낸다<br>조합 중 Shift+Enter는 글자를 보낸 뒤 줄을 바꾼다<br>포커스가 바뀌어도 중복해서 보내지 않는다 | U, B | 있음: terminal-ime, xterm, ghostty | - |
| T4-2 | 입력 이벤트 진단 | 문제를 재현할 때만 쓰는 진단 화면이므로 수동으로 확인한다 | M | 없음 | 하 |
| T4-3 | 여러 탭에 동시 입력 | 대상 탭을 켜고 끄고 고른다<br>＋켜진 탭에만 입력이 전달된다<br>＋닫거나 끊긴 탭에는 보내지 않는다 | U, B | 일부: pane-layout | 상 |
| T4-4 | 텍스트 붙여넣기 | 여러 줄 붙여넣기 모드를 지킨다<br>＋우클릭과 버튼으로 붙여넣는다 | U, B | 일부: pane-layout | 상 |
| T4-5 | 이미지·파일 붙여넣기 | 엑셀처럼 텍스트와 그림이 함께 있으면 텍스트를 붙인다<br>파일 이름을 안전하게 바꾼다<br>＋/tmp에 올린 경로를 입력하고, 실패하면 현재 SFTP 폴더에 올린다 | U, B, L | 일부: pane-layout | 중 |
| T4-6 | 마우스·휠 | 원격 프로그램이 원할 때만 휠을 보낸다<br>끌면 텍스트를 고른다 | U, B | 있음: pane-layout, xterm, ghostty | - |

#### T5 파일(SFTP)

| ID | 소분류 | 확인할 결과 | 방식 | 현재 테스트 | 우선순위 |
| --- | --- | --- | --- | --- | --- |
| T5-1 | 원격 파일 목록·이동 | ＋폴더와 파일을 보여주고 상위·하위로 이동한다<br>＋숨김 파일을 켜고 끈다<br>＋이름·크기·날짜로 정렬한다 | L, B | 없음 | 상 |
| T5-2 | 원격 파일 만들기·이름 변경·삭제 | ＋폴더를 만들고 이름을 바꾼다<br>＋폴더를 지우면 안의 파일까지 지우므로 먼저 확인을 받는다<br>＋끌어서 다른 폴더로 옮긴다 | L, B | 없음 | 상 |
| T5-3 | 업로드·다운로드 | ＋올리고 내려받은 파일의 내용이 같다<br>＋크기 제한을 넘으면 오류를 알린다<br>＋폴더째 주고받는다 | L, B | 없음 | 상 |
| T5-4 | 원격 파일 편집 | ＋열어서 고친 내용을 저장한다<br>＋저장에 실패하면 변경 표시를 남긴다<br>＋로컬 PC·WSL·브리지·서버 중 맞는 경로로 저장한다 | L, B | 없음 | 상 |
| T5-5 | 로컬 PC 파일 화면 | ＋목록을 보고 폴더를 옮긴다<br>＋새 폴더·이름 변경·삭제가 동작한다<br>＋로컬과 원격 사이로 끌면 맞는 방향으로 전송한다 | B | 없음 | 중 |

### DBConn — DB 연결과 SQL

#### D1 연결 프로필

| ID | 소분류 | 확인할 결과 | 방식 | 현재 테스트 | 우선순위 |
| --- | --- | --- | --- | --- | --- |
| D1-1 | 프로필 등록·수정·삭제 | 접속 정보를 암호화해 저장한다<br>이름을 바꾸고 삭제한다<br>＋암호를 비워 두고 수정하면 기존 암호를 유지한다<br>＋등록 화면에서 저장한다 | A, B | 일부: server, dbconn-tree | 상 |
| D1-2 | 폴더 관리 | 폴더와 프로필을 옮긴다<br>삭제 실패를 알린다<br>＋폴더를 지우면 안의 프로필은 최상위로 옮겨지고 지워지지 않는다 | A, B | 일부: server, dbconn-tree | 중 |
| D1-3 | 연결 URL | 암호를 빼고 URL을 복사한다<br>＋네 가지 DB의 URL을 읽어 입력 화면을 채운다<br>＋포트가 없으면 기본 포트를 쓴다<br>＋특수문자가 든 암호를 읽는다 | U, B | 일부: dbconn-tree | 중 |
| D1-4 | 연결 테스트·연결·해제 | 연결 상태를 표시하고 새로고침 후 복원한다<br>＋실제 DB에 접속하고, 실패하면 이유를 알린다 | E, B | 일부: dbconn-tree, auth-session | 상 |

#### D2 객체 탐색

| ID | 소분류 | 확인할 결과 | 방식 | 현재 테스트 | 우선순위 |
| --- | --- | --- | --- | --- | --- |
| D2-1 | 트리 표시·검색·선택 | 폴더부터 컬럼까지 순서대로 보여준다<br>이름·주석으로 찾는다<br>Ctrl·Shift로 여러 개를 고른다 | B | 있음: dbconn-tree | - |
| D2-2 | 카탈로그·컬럼 조회 | ＋DB 종류별로 스키마, 테이블, 뷰, 인덱스, 시퀀스, 함수를 읽는다<br>＋일부 조회 권한이 없어도 나머지를 보여준다<br>＋기본 키와 외래 키를 표시한다 | E | 없음 | 상 |
| D2-3 | 상세 보기 | 상세 화면을 연다<br>＋실제 테이블의 컬럼, 인덱스, 외래 키, 크기를 보여준다 | E, B | 일부: dbconn-tree | 중 |
| D2-4 | DDL 추출·쿼리 생성 | 테이블 DDL과 SELECT·INSERT를 만든다<br>＋추출한 DDL을 빈 DB에서 실행하면 같은 객체가 만들어진다 | U, E, B | 일부: server, dbconn-tree | 중 |
| D2-5 | 객체 삭제 | 종류별 DROP 문을 만든다<br>읽기 전용이면 거부한다<br>＋운영 DB에서는 DROP을 입력해야 삭제 버튼이 켜진다<br>＋실제 DB에서 고른 객체만 지운다 | U, A, E, B | 일부: server, dbconn-tree | 상 |

#### D3 SQL 편집

| ID | 소분류 | 확인할 결과 | 방식 | 현재 테스트 | 우선순위 |
| --- | --- | --- | --- | --- | --- |
| D3-1 | 자동완성 후보 | FROM·JOIN 뒤에는 테이블을 먼저 제안한다<br>별칭의 컬럼을 찾는다<br>문자열과 주석 안에서는 제안하지 않는다 | U | 있음: sql-suggestions | - |
| D3-2 | 자동완성 화면 | ＋후보를 키보드와 마우스로 고른다<br>＋고르면 커서 위치의 단어만 바뀐다<br>＋Esc로 닫는다 | B | 없음 | 중 |
| D3-3 | SQL 탭·자동 저장 | 새 탭에 SQL을 연다<br>＋입력을 멈추면 저장하고 탭을 바꾸기 전에도 저장한다<br>＋이름 변경·복제·닫기가 동작한다 | B | 일부: dbconn-tree | 상 |
| D3-4 | SQL 파일 저장소 | 외부에서 추가한 파일도 목록에 넣는다<br>고른 기준에 맞는 파일만 정리한다<br>＋한 파일을 삭제한다<br>＋마지막으로 연 탭을 기억한다 | S, A | 일부: sql-store, server | 중 |

#### D4 쿼리 실행

| ID | 소분류 | 확인할 결과 | 방식 | 현재 테스트 | 우선순위 |
| --- | --- | --- | --- | --- | --- |
| D4-1 | 문장 분리·쓰기 차단 | 주석, 문자열, 달러 인용을 구분해 문장을 나눈다<br>읽기 전용이면 데이터 변경을 거부한다<br>＋여러 문장 중 하나만 변경 구문이어도 전부 실행하지 않는다<br>＋WITH·EXPLAIN ANALYZE·SELECT INTO 안의 변경 구문도 막는다(현재 버그) | U, A | 일부: server | 상 |
| D4-2 | 조회·변경 실행 | 상위 200건 조회를 요청한다<br>＋실제 DB에서 결과와 변경 건수를 받는다<br>＋최대 행 수에서 잘렸음을 알린다<br>＋NULL·날짜·이진·큰 숫자를 올바르게 표시한다<br>＋커서 위치의 문장만 실행한다 | E, B | 일부: dbconn-tree | 상 |
| D4-3 | 실행 계획 | ＋DB 종류별 실행 계획을 보여준다<br>＋읽기 전용이면 변경 구문의 EXPLAIN ANALYZE를 거부한다 | E, B | 없음 | 중 |

#### D5 결과

| ID | 소분류 | 확인할 결과 | 방식 | 현재 테스트 | 우선순위 |
| --- | --- | --- | --- | --- | --- |
| D5-1 | 결과 표·정렬·탭 | 결과 표를 그린다<br>＋머리글을 누르면 정렬한다<br>＋결과 탭을 고정하고 닫는다<br>＋열 너비를 바꾼다 | B | 일부: dbconn-tree | 중 |
| D5-2 | 복사·내보내기 | ＋셀, 행, 전체를 복사한다<br>＋쉼표·따옴표·줄바꿈이 든 값도 CSV로 바르게 내보낸다<br>＋JSON으로 내보낸다 | B | 없음 | 상 |
| D5-3 | 실행 이력 | ＋이력에서 편집기에 넣고 새 탭으로 열고 지운다 | B | 없음: dbconn-tree | 하 |

### 로컬 브리지 — 내 PC에서 실행하는 에이전트

#### B1 실행·보안

| ID | 소분류 | 확인할 결과 | 방식 | 현재 테스트 | 우선순위 |
| --- | --- | --- | --- | --- | --- |
| B1-1 | 토큰 인증·CORS | 토큰이 없거나 틀리면 401<br>브라우저의 로컬 네트워크 사전 요청에 응답한다<br>＋WebSocket도 토큰이 틀리면 연결을 거부한다 | A | 일부: bridge | 상 |
| B1-2 | 시작·중지·설치 명령 | ＋백그라운드로 시작하고 상태를 보고 중지한다<br>＋이미 실행 중이면 다시 띄우지 않는다<br>＋설치와 제거가 파일을 남기지 않는다(임시 홈 폴더 사용) | L | 없음 | 중 |
| B1-3 | WebSocket 통신 | 터미널 입출력을 주고받는다<br>＋나뉘어 온 프레임과 큰 메시지를 처리한다 | A | 일부: bridge | 중 |

#### B2 터미널

| ID | 소분류 | 확인할 결과 | 방식 | 현재 테스트 | 우선순위 |
| --- | --- | --- | --- | --- | --- |
| B2-1 | WSL·로컬 셸 | 다시 연결하면 같은 셸과 이전 출력이 나온다<br>나뉘어 온 한글을 합친다<br>WSL 출력의 문자 인코딩을 구분한다<br>＋닫으면 셸이 종료된다<br>실제 WSL은 Windows에서 수동 확인 | A, M | 일부: bridge | 상 |
| B2-2 | SSH 터미널 | 접속 준비와 종료 요청을 받는다<br>＋로컬 SSH 서버에 접속해 입출력하고 다시 붙는다<br>＋준비 티켓은 한 번만 쓸 수 있다 | L | 일부: bridge | 상 |

#### B3 파일

| ID | 소분류 | 확인할 결과 | 방식 | 현재 테스트 | 우선순위 |
| --- | --- | --- | --- | --- | --- |
| B3-1 | WSL 파일 | 폴더를 만들고 읽고 쓰고 이름을 바꾸고 지운다<br>＋파일을 올리고 내려받는다 | A | 일부: bridge | 상 |
| B3-2 | 로컬 PC 파일 | 폴더를 만들고 읽고 쓰고 이름을 바꾸고 지운다<br>＋파일을 올리고 내려받는다<br>탐색기 열기는 수동 확인 | A, M | 일부: bridge | 상 |
| B3-3 | 로컬↔WSL 전송 | 양쪽으로 파일을 복사한다<br>＋폴더째 복사한다 | A | 일부: bridge | 중 |
| B3-4 | 로컬↔SSH 전송 | ＋폴더째 올리고 내려받아 내용이 같은지 확인한다 | L | 없음 | 상 |
| B3-5 | SSH SFTP | ＋목록·만들기·이름 변경·삭제·읽기·쓰기·전송이 서버 직접 연결과 같은 결과를 낸다 | L | 없음 | 상 |

#### B4 DB

| ID | 소분류 | 확인할 결과 | 방식 | 현재 테스트 | 우선순위 |
| --- | --- | --- | --- | --- | --- |
| B4-1 | 브리지 DB 기능 | 읽기 전용이면 변경 구문을 거부한다<br>＋서버 직접 연결과 같은 결과를 낸다 | A, E | 일부: bridge | 상 |

## 7. 함수와 API 목록

`✗`는 현재 자동 테스트에서 한 번도 실행되지 않은 항목이다. 괄호는 그 함수 안에 정의된 함수이며 `×숫자`는 같은 이름의 개수다. 경로는 `src/` 기준이다.

#### C1 공통 > 인증·보안

**C1-1 최초 암호 설정·잠금 해제** (실행 11/11)

- `server/auth/crypto-vault.ts`: deriveKey, constructor, isInitialized, readMeta, initialize, unlock, verifyKey
- `server/routes/auth-routes.ts`: handleAuthRoutes
- `client/auth/auth.ts`: showAuthScreen, enterApp, bootAuth
- API: `GET /api/auth/status`, `POST /api/auth/setup`, ✗`POST /api/auth/unlock`

**C1-2 잠금** (실행 0/0)

- API: `POST /api/auth/lock`

**C1-3 마스터 암호 변경** (실행 1/2)

- `server/auth/crypto-vault.ts`: changeMasterPassword
- `server/auth/session-manager.ts`: ✗replaceAllKeys
- API: ✗`POST /api/auth/change-password`

**C1-4 암호화 저장** (실행 6/6)

- `server/auth/crypto-vault.ts`: atomicWriteFile, encryptJsonWithKey, decryptJsonWithKey, storePath, readEncrypted, writeEncrypted

**C1-5 세션·쿠키** (실행 12/13)

- `server/auth/session-manager.ts`: parseCookies, constructor, create, get, getFromRequest, revoke, ✗clearAll, prune, buildSetCookieHeader
- `server/auth/access-control.ts`: createAccessControl (rememberUnlockKey, resolveSessionOrCloudflare, requireUnlockedSession)

**C1-6 Cloudflare Access 자동 해제** (실행 4/4)

- `server/auth/crypto-vault.ts`: saveAutoUnlockKey, readAutoUnlockKey
- `server/auth/cloudflare-access.ts`: decodeJwtPayload, extractCloudflareAccessSession

#### C2 공통 > 화면 틀

**C2-1 메뉴 전환·사이드바·하단 패널** (실행 4/7)

- `client/layout/events.ts`: ✗toggleDrawer, ✗toggleSidebar, ✗toggleBottomPanel
- `client/layout/navigation.ts`: syncLayoutControls, setTabSwitchHandlers, switchTab
- `client/layout/drawer.ts`: closeDrawer

**C2-2 전역 이벤트·단축키** (실행 3/5)

- `client/layout/events.ts`: wireShellEvents (leaveDbconn, enterSettings, ✗toggleTheme, ✗doLock)
- `client/main.ts`: (모듈 코드)

**C2-3 영역 크기 조절** (실행 2/4)

- `client/layout/splitters.ts`: attachHorizontalSplitter (✗done), initSidebarSplitters (✗done)

**C2-4 밝은·어두운 테마** (실행 3/3)

- `client/layout/theme.ts`: applyTheme, initTheme
- `client/core/theme.ts`: isLightThemeActive

**C2-5 대화상자** (실행 7/14)

- `client/ui/modal.ts`: applyModalPosition, initModalDragging (✗endDrag), openModal, closeModal, openConfirmModal (finish, ✗onclick), ✗openThreeWayModal (✗finish, ✗onclick), openPromptModal (✗finish, ✗onclick)

**C2-6 우클릭 메뉴·알림 문구·아이콘** (실행 3/3)

- `client/ui/context-menu.ts`: showContextMenu, hideContextMenu
- `client/ui/toast.ts`: toast

**C2-7 클립보드·DOM·API 호출 도우미** (실행 7/9)

- `client/core/clipboard.ts`: copyTextToClipboard, ✗readTextFromClipboard
- `client/core/dom.ts`: qs, qsa
- `client/core/api.ts`: setUnauthorizedHandler, api
- `client/core/state.ts`: loadLocalJson
- `client/core/text.ts`: ✗normalizeLines, formatSize

**C2-8 공용 탭 배치 계산** (실행 13/13)

- `client/layout/pane-layout.ts`: createPaneNode, createSplitNode, getAllPanes, findPaneById, findPaneContainingTab, getTopRightPane, pruneEmptyPanes, replaceNodeById, addTabToPane, removeTabFromLayout, reorderOrMoveTab, splitPaneWithTab, computeDropZone

#### C3 공통 > PWA

**C3-1 앱 설치 안내** (실행 4/6)

- `client/layout/pwa.ts`: isStandalonePwa, isIosSafari, updatePwaInstallUi, ✗openPwaInstallGuideModal, initPwa (✗triggerInstall)

**C3-2 서비스 워커** (실행 0/0)

- `client/service-worker.ts`: (모듈 코드)

#### C4 공통 > 설정

**C4-1 서버 정보·설정 화면** (실행 2/2)

- `client/settings/settings.ts`: loadSettingsInfo
- `client/settings/events.ts`: wireSettingsEvents

**C4-2 SQL 파일 정리 화면** (실행 2/3)

- `client/settings/settings.ts`: renderSettingsSqlList, loadSettingsSqlFiles, ✗runSettingsSqlCleanup

#### C5 공통 > 서버 기반

**C5-1 서버 시작·라우팅·정적 파일** (실행 7/7)

- `server/app.ts`: createHtoolsServer (requestHandler, start, close)
- `server/index.ts`: (모듈 코드)
- `server/http/static-file.ts`: serveStaticFile
- `server/routes/static-routes.ts`: handleStaticRoutes
- `server/routes/system-routes.ts`: handleSystemRoutes
- API: `GET / (정적 파일)`, `GET /api/`, `GET /api/health`, `GET /api/agent/download`

**C5-2 요청·응답 처리** (실행 3/4)

- `server/http/request.ts`: readJsonBody, ✗readRawBody
- `server/http/response.ts`: sendJson, sendError

**C5-3 환경 설정** (실행 3/3)

- `server/config.ts`: resolvePath, loadConfig, ensureStorageDirs

#### C6 공통 > 빌드·배포

**C6-1 빌드** (실행 0/3)

- `scripts/build.mjs`: ✗setup, ✗outputPath, ✗hashPublicDirectory

**C6-2 배포 스크립트** (실행 0/0)

- `scripts/release.sh`: (스크립트 전체)

#### N1 VSMM > 메모 관리

**N1-1 메모 생성** (실행 6/9)

- `server/vsmm/vsmm-store.ts`: createNote
- `client/vsmm/tree.ts`: ✗defaultTimestampName (✗pad), beginVsmmInline (focusInlineInput), buildVsmmInlineRow (syncToggle, ✗cancel, commit)
- API: ✗`POST /api/vsmm/notes`

**N1-2 본문 읽기·저장** (실행 6/7)

- `server/vsmm/vsmm-store.ts`: getNote, saveNote
- `client/vsmm/note-tabs.ts`: saveVsmmTab, ✗saveCurrentVsmmNote, setVsmmTabDirty
- `client/vsmm/note-save.ts`: saveVsmmNote, saveInOrder
- API: `GET /api/vsmm/note`, `PUT /api/vsmm/note`

**N1-3 이름·형식 변경** (실행 4/4)

- `server/vsmm/vsmm-store.ts`: renameOrConvert
- `client/vsmm/note-tabs.ts`: syncVsmmTabAfterRename, convertVsmmFormat
- `client/vsmm/tree.ts`: flushActiveVsmmBeforeRename
- API: ✗`POST /api/vsmm/notes/rename`

**N1-4 메모 삭제** (실행 1/2)

- `server/vsmm/vsmm-store.ts`: deleteNotes
- `client/vsmm/note-tabs.ts`: ✗deleteVsmmNote
- API: ✗`POST /api/vsmm/notes/delete`

**N1-5 복제·복사·붙여넣기** (실행 1/4)

- `server/vsmm/vsmm-store.ts`: duplicateNotes
- `client/vsmm/tree.ts`: ✗duplicateVsmmNotes, ✗pasteVsmmNotes, ✗copyVsmmContent
- API: `POST /api/vsmm/notes/duplicate`

**N1-6 외부 변경 감지** (실행 2/3)

- `client/vsmm/note-tabs.ts`: ✗checkVsmmExternalChangesOnFocus, applyFreshNoteToTab, reloadVsmmNote

#### N2 VSMM > 메모 트리

**N2-1 트리 표시·정렬·검색** (실행 15/15)

- `server/vsmm/note-meta.ts`: buildTree (compareIds, build), noteBreadcrumb
- `server/vsmm/note-names.ts`: classifyChar, tokenizeNoteName, compareNoteNames
- `server/vsmm/vsmm-store.ts`: getTree, collectTimestamps
- `client/vsmm/tree.ts`: indexVsmmTree, loadVsmmTree, filterVsmmItems, renderVsmmTree (renderItems), createVsmmRow
- API: `GET /api/vsmm/tree`

**N2-2 계층 이동** (실행 3/5)

- `server/vsmm/vsmm-store.ts`: ✗moveNotes
- `server/vsmm/note-meta.ts`: ✗isDescendant, collectSubtreeIds (visit), hasSiblingWithName
- API: ✗`POST /api/vsmm/notes/move`

**N2-3 즐겨찾기** (실행 2/7)

- `server/vsmm/vsmm-store.ts`: setFavorites, moveFavorite
- `client/vsmm/tree.ts`: ✗wireVsmmFavoriteDrag (✗clearMarker, ✗isAfter), ✗moveVsmmFavorite
- `client/vsmm/note-tabs.ts`: ✗toggleVsmmFavorite
- API: ✗`POST /api/vsmm/notes/favorite`, ✗`POST /api/vsmm/notes/favorite/move`

**N2-4 트리 메뉴·화면 연결** (실행 3/24)

- `client/vsmm/tree.ts`: openVsmmItemMenu (✗onClick×16, onClick), ✗openVsmmRootMenu (✗onClick×4)
- `client/vsmm/events.ts`: wireVsmmEvents

#### N3 VSMM > 탭·분할

**N3-1 탭 열기·닫기·전환** (실행 28/33)

- `client/vsmm/note-tabs.ts`: showVsmmNoteStage, getVsmmTabById, getVsmmTabByNoteId, getActiveVsmmTab, syncVsmmActiveNoteRef, createVsmmTabEditor (scheduleAutoSave, onChange, ✗onSave, ✗onPickNoteLink, ✗onOpenNoteLink, ✗onOpenExternal, ✗onFocusRename), closeVsmmTab, closeAllVsmmTabs, setActiveVsmmTab, openVsmmNote, openVsmmTabContextMenu (onClick×7)
- `client/vsmm/workspace.ts`: focusVsmmPane, buildLayout, buildPane, buildTabStrip, buildTab, buildPaneActions, createActionButton, renderVsmmWorkspace

**N3-2 탭 끌기·분할** (실행 18/18)

- `client/vsmm/note-tabs.ts`: splitVsmmTab, openVsmmNoteInSplit
- `client/vsmm/workspace.ts`: applyTabMove, dropTabIntoStrip, wireTabDrag (isBeforeMiddle), buildSplit, createSplitSlot
- `client/vsmm/pane-drop.ts`: getDraggedTabId, clearVsmmDragVisuals, createDropLayer (showPreview, clearPreview, zoneAt)
- `client/vsmm/pane-splitter.ts`: createPaneSplitter (setSizes, pointerPos, endDrag)

#### N4 VSMM > 창

**N4-1 창 열기·닫기·포커스** (실행 33/33)

- `client/vsmm/floating-windows.ts`: getVsmmWindowsLayer, getTopVisibleVsmmWindow, updateVsmmWindowsLayerVisibility, focusVsmmFloatingWindow, minimizeVsmmFloatingWindow, restoreVsmmFloatingWindow, setVsmmFloatingDirty, saveVsmmFloatingWindow, syncVsmmFloatingWindowAfterExternalSave, syncVsmmFloatingWindowAfterRename, closeVsmmFloatingWindow, closeAllVsmmFloatingWindows, createVsmmWindowState, scheduleVsmmFloatingAutoSave, mountTextEditor, mountBlockEditor (onChange, onSave, onPickNoteLink, onOpenNoteLink, onOpenExternal, onFocusRename), openVsmmWindowMenu (onClick×5), wireVsmmWindowHeader, openVsmmFloatingWindow, loadVsmmFloatingWindow
- `client/vsmm/floating-window-element.ts`: syncVsmmWinMaxButton, createVsmmWindowElement

**N4-2 창 이동·크기·최대화** (실행 11/11)

- `client/vsmm/floating-windows.ts`: toggleVsmmWindowMaximized, clampVsmmFloatingWindows
- `client/vsmm/floating-window-geometry.ts`: getVsmmWindowsStage, defaultVsmmWindowRect, applyVsmmFloatingRect, wireVsmmWindowDrag (endDrag), resizedRect, wireResizeHandle (endResize), wireVsmmWindowResize

**N4-3 창 정렬** (실행 1/2)

- `client/vsmm/floating-windows.ts`: ✗arrangeVsmmFloatingWindows, renderVsmmWindowDock

#### N5 VSMM > 편집기

**N5-1 블록 편집기 입력·저장 형식** (실행 0/42)

- `client/note-editor/index.tsx`: ✗newReminderId, ✗reminderInline, ✗restoreReminderLink, ✗placeRemindersFirst (✗isReminder), ✗readVsmmBlocks, ✗writeVsmmBlocks, ✗filterMenuItems, ✗LinkIcon, ✗blocksToPlainText (✗inlineText), ✗VsmmBlockNoteComponent (✗restoreReminders, ✗hasReminder, ✗collectReminderIds, ✗focusReminderCalendar, ✗convertToReminder, ✗serializeCurrent, ✗loadNote, ✗getSerializedContent, ✗getMarkdown, ✗focus, ✗insertLink, ✗setTheme, ✗handleChange, ✗getSlashMenuItems, ✗onItemClick×2, ✗onKeyDown, ✗onClick, ✗extractSelectedPlainText, ✗onBeforeCopy, ✗onAfterCopy), ✗mount (✗loadNote, ✗tryLoad, ✗getSerializedContent, ✗getMarkdown, ✗focus, ✗insertLink, ✗setTheme, ✗destroy)

**N5-2 노트 링크** (실행 2/2)

- `client/vsmm/note-tabs.ts`: openNoteLinkPickerModal (render)

**N5-3 이미지 넣기** (실행 4/28)

- `client/note-editor/images/image-options.ts`: ✗supportedImage, ✗imageOptions (✗uploadFile, ✗onload, ✗onerror, ✗resolveFileUrl)
- `client/note-editor/images/insert-image.ts`: ✗init, ✗apply, ✗canInsertAt, ✗prepareInsert (✗removeAnchor, ✗insert), ✗imageFiles, ✗imageInsertion (✗pasteHandler, ✗mount), ✗imageMenuItems (✗onItemClick, ✗onchange)
- `client/vsmm/images.ts`: ✗saveImage, ✗readImage, ✗imageError
- `server/vsmm/note-images.ts`: identify, imageDirectory, saveImage, readImage, ✗imageReferences
- `shared/note-image/image-size.ts`: ✗imageSize
- API: `PUT /api/vsmm/image`, `GET /api/vsmm/image`

**N5-4 이미지 크기·표시** (실행 0/11)

- `client/note-editor/images/inline-image.tsx`: ✗useImageSizing, ✗SizeDialog, ✗createImageSchema (✗toExternalHTML, ✗InlineImage, ✗resize, ✗detach, ✗apply), ✗ImageToolbar (✗selector, ✗apply)

**N5-5 Markdown·텍스트 변환 저장** (실행 12/14)

- `server/vsmm/note-blocks.ts`: writeBlocks, readBlocks, newPage, inlinePlainText, inlineToMarkdown, blocksToMarkdown (visit), parseInlineMarkdown, markdownToBlocksDocument, blocksToPlainText (visit), noteContentToPlainText, ✗plainTextToBlocksDocument, ✗renderMarkdownHtml
- API: ✗`POST /api/vsmm/preview`

#### N6 VSMM > 미리 알림

**N6-1 알림 일정 저장** (실행 10/13)

- `server/vsmm/vsmm-store.ts`: readReminders, writeReminders, getReminders, setReminder (matches), readReminderText
- `server/vsmm/note-blocks.ts`: reminderText (isReminder)
- `client/vsmm/reminders.ts`: vsmmReminderActions (✗read, ✗matches, save, ✗reportError)
- API: ✗`GET·PUT /api/vsmm/reminders`

**N6-2 알림 발송·미루기** (실행 6/9)

- `server/vsmm/vsmm-store.ts`: snoozeReminder, claimDueReminders (isDue)
- `server/vsmm/note-blocks.ts`: nextNotificationTime
- `client/vsmm/reminders.ts`: refreshVsmmReminders, ✗openRemindedVsmmNote, ✗showVsmmReminder (✗pad), setVsmmReminderStartupCheck
- API: ✗`POST /api/vsmm/reminders/snooze`, ✗`POST /api/vsmm/reminders/due`

**N6-3 날짜·시간 입력** (실행 0/24)

- `client/note-editor/reminder.tsx`: ✗reminderHref, ✗localDateTime, ✗displayDateTime, ✗nextMinute, ✗joinDateTime, ✗normalizeDateTime, ✗adjustDateTime, ✗ReminderDateFields (✗onWheel, ✗renderSegments), ✗CalendarIcon, ✗BellIcon, ✗ReminderFormattingToolbar (✗ReminderSelect, ✗selector, ✗onClick), ✗placeDialog, ✗ReminderDate (✗openPicker, ✗startMove, ✗save), ✗createReminderInlineContent (✗render, ✗toExternalHTML)

#### N7 VSMM > 템플릿 변환

**N7-1 형식 변환** (실행 12/28)

- `server/vsmm/template-converter.ts`: convertTemplate, markdownToHtml, ✗markdownToText, ✗textToHtml, ✗textToMarkdown (✗escapeLine), textToUnicode, ✗unicodeToText, textToJson, ✗jsonToText, ✗parseScalarValue, ✗escapeHtml, decodeEntities, parseAttrs, parseHtml, collapseText, ✗rawText, ✗htmlToText (✗render), ✗wrapCode, htmlToMarkdown (renderChildren, renderInline, ✗renderList, ✗renderTable, ✗collect, ✗padRow, renderNode)
- API: `POST /api/vsmm/convert`

**N7-2 변환 화면** (실행 1/5)

- `client/vsmm/events.ts`: wireConverterEvents
- `client/vsmm/converter.ts`: ✗openConverterPage, ✗formatStats, ✗syncConverterUi, ✗runConverter

#### N8 VSMM > 메모 저장소

**N8-1 파일·메타 정보 관리** (실행 29/29)

- `server/vsmm/vsmm-store.ts`: constructor, serialize, validateNoteId, ensureRoot, resolveNotePath, scanNotes (walk), readMetaFile, writeMetaFile, syncMetaUnlocked
- `server/vsmm/note-meta.ts`: emptyMeta, parseMeta, serializeMeta, sha256, reconcileMeta (resolveParent, uniqueUid)
- `server/vsmm/note-names.ts`: noteSuffix, isTextNote, noteFormat, formatNoteFilePrefix, extractNoteFilePrefix, stripNoteFilePrefix, noteName, displayName, validName, generateUid, generateFilePrefix
- `server/routes/vsmm-routes.ts`: handleVsmmRoutes

#### T1 VSsh > 연결 프로필

**T1-1 세션 등록·수정·삭제** (실행 3/6)

- `server/vssh/vssh-service.ts`: sanitizeSessionForList, getSessionDecrypted, saveSession, ✗deleteSession
- `client/vssh/session-modal.ts`: ✗openSshSessionModal (✗syncFormSections)
- API: `POST /api/vssh/sessions`, ✗`PUT /api/vssh/sessions/`, ✗`DELETE /api/vssh/sessions/`, `POST /api/vssh/sessions/…/connect-info`

**T1-2 폴더 관리** (실행 3/10)

- `server/vssh/vssh-service.ts`: addFolder, ✗renameFolder, moveFolder, moveSession, ✗deleteFolder
- `client/vssh/tree.ts`: ✗isVsshFolderDescendant, ✗moveVsshTreeItem, ✗promptNewSshFolder, ✗promptRenameSshFolder, ✗deleteSshFolder
- API: `POST /api/vssh/folders`, `POST /api/vssh/folders/…/move`, ✗`PUT /api/vssh/folders/`, ✗`DELETE /api/vssh/folders/`, `POST /api/vssh/sessions/…/move`

**T1-3 세션 트리·메뉴** (실행 10/31)

- `server/vssh/vssh-service.ts`: defaultStore, constructor, readStore, writeStore, listTree
- `client/vssh/tree.ts`: loadVsshTree, renderVsshTree (✗clearDropHighlights, ✗countFolderItems, renderFolder, ✗openFolderMenu, ✗onClick×10, ✗openSessionMenu), ✗deleteSshSession, ✗pasteSshSession
- `client/vssh/events.ts`: wireVsshEvents (✗onClick×4, ✗onConnected)
- `server/routes/vssh-routes.ts`: handleVsshRoutes
- API: `GET /api/vssh/tree`

#### T2 VSsh > 터미널 연결

**T2-1 서버 직접 SSH 연결** (실행 0/17)

- `server/vssh/vssh-service.ts`: ✗attachTerminalWebSocket (✗attachSocketToEntry, ✗sendToSocket, ✗handleDetach, ✗pushOutput, ✗setStatus, ✗destroy)
- `client/vssh/terminal.ts`: ✗connectSshSession (✗onConnected×2), ✗syncSshTabStatusBar, ✗attachSshWebSocketEvents, ✗openSshSocketForTab, ✗ensureTerminalInstanceForTab (✗sendNewline, ✗allowTerminalKey)
- `shared/ssh/connection.ts`: ✗buildSshConnectConfig

**T2-2 연결 유지·재접속** (실행 1/3)

- `client/vssh/session-state.ts`: ✗persistVsshSessionState, ✗connectPendingRestoredWslTabs, restoreVsshSessionState

**T2-3 연결 목록·종료** (실행 2/3)

- `server/vssh/vssh-service.ts`: listLiveTerminals, ✗closeTerminal, closeAllTerminals
- API: `GET /api/vssh/terminals`, ✗`DELETE /api/vssh/terminals`, ✗`DELETE /api/vssh/terminals/`

**T2-4 WSL 연결** (실행 1/4)

- `client/vssh/wsl.ts`: syncLocalWslSessionsIntoTree, ✗handleWslTargetsList, ✗openLocalWslPicker, ✗connectLocalWslTarget

**T2-5 브리지 경유 연결 설정** (실행 1/7)

- `client/vssh/local-bridge.ts`: ✗bridgeApi, syncLocalBridgeSettingsUi, ✗downloadViaFetch, ✗downloadLocalBridgeAgent, ✗openLocalBridgeSetupModal, ✗prepareLocalBridgeSshSession, ✗resolveDbProfileForLocalBridge

#### T3 VSsh > 터미널 작업 공간

**T3-1 탭 열기·닫기·메뉴** (실행 0/26)

- `client/vssh/workspace.ts`: ✗focusVsshPane, ✗mountActiveTabInPaneElement, ✗activateSshTab, ✗closeSshTab, ✗buildSshTabContextMenuItems (✗onClick×12), ✗buildSshTabStripContextMenuItems (✗onClick×4), ✗populatePaneTabStrip, ✗updateVsshPaneTabBars, ✗renderSshTabs, ✗renderVsshWorkspace

**T3-2 탭 끌기·분할** (실행 1/8)

- `client/vssh/workspace.ts`: ✗clearVsshTabDragIndicators, ✗reorderOrMoveVsshTab, ✗splitVsshPaneWithTab, ✗attachPaneSplitter (✗done), ✗renderVsshPaneElement, ✗renderVsshLayoutNode
- `client/vssh/terminal.ts`: fitActiveSshTerminal

**T3-3 글꼴·색상** (실행 4/4)

- `client/vssh/terminal-theme.ts`: getTerminalTheme (cssVar), getEffectiveTerminalFontFamily, syncTerminalThemes

#### T4 VSsh > 터미널 입력

**T4-1 한글 입력** (실행 31/32)

- `client/vssh/terminal-ime.ts`: createEnterRepostFilter (arm, reset, consume), getJamo, composeJamo (flush), createTerminalImeAddon (flushAfterComposition, composing, runAfterComposition, activate, position, isDesktop, show, start, setJamoKeys, commitJamoKeys, scheduleRefocus, finish, dispose), isEnter, isShiftEnter
- `client/vssh/terminal-ime-ghostty.ts`: createGhosttyImeAddon (hide, ✗composing, activate, draw, position, finishInterrupted, scheduleRecovery, dispose)

**T4-2 입력 이벤트 진단** (실행 0/1)

- `client/vssh/ime-debug.ts`: ✗showImeEvents

**T4-3 여러 탭에 동시 입력** (실행 6/15)

- `client/vssh/terminal-helpers.ts`: toggleBroadcastShiftClick, enableBroadcastTab, disableBroadcastTab, enableAllBroadcastTabs, disableAllBroadcastTabs, getBroadcastTargetTabIds
- `client/vssh/terminal.ts`: ✗getVsshTabById, ✗getAllSshTerminalTabIds, ✗getBroadcastTargetTabs, ✗sendInputToTerminalTab
- `client/vssh/broadcast.ts`: ✗handleShiftClickBroadcastTab, ✗enableBroadcastForTab, ✗disableBroadcastForTab, ✗enableBroadcastForAllTabs, ✗disableBroadcastForAllTabs

**T4-4 텍스트 붙여넣기** (실행 1/5)

- `client/vssh/terminal.ts`: ✗pasteTextIntoTerminalTab
- `client/vssh/terminal-helpers.ts`: formatTerminalPastePayload
- `client/vssh/terminal-paste.ts`: ✗readClipboardPayload, ✗pasteClipboardIntoTerminalTab
- `client/vssh/terminal-engine.ts`: ✗usesBracketedPaste

**T4-5 이미지·파일 붙여넣기** (실행 6/11)

- `client/vssh/terminal-helpers.ts`: extensionForImageMime, buildClipboardImageFileName (pad), sanitizeDroppedFileName (pad), shouldTreatAsImagePaste
- `client/vssh/terminal-paste.ts`: ✗extractImageFromDataTransfer, ✗uploadBufferToTargetSession (✗tryUpload), ✗pasteImageBlobIntoTerminalTab, ✗pasteDroppedFilesIntoTerminalTab

**T4-6 마우스·휠** (실행 5/5)

- `client/vssh/terminal-helpers.ts`: createMouseReportingFilter (filter, acceptsWheel), forwardWheelToProgram (cell)

#### T5 VSsh > 파일(SFTP)

**T5-1 원격 파일 목록·이동** (실행 2/29)

- `shared/ssh/sftp.ts`: ✗withSshSftp (✗finish), ✗sftpListWithSession
- `server/vssh/vssh-service.ts`: ✗sftpList
- `client/sftp/remote-explorer.ts`: ✗getActiveSftpSession, ✗getCurrentSftpPath, ✗setSftpPanelVisible, ✗loadSftpDir, ✗getSortedVisibleSftpEntries, ✗joinPosixPath, ✗parentPosixPath, ✗renderSftpEntries (✗commit, ✗onClick×8), initSftpColumnResizers (✗done)
- `client/sftp/events.ts`: wireLocalExplorerEvents (✗onClick×5)
- API: ✗`GET /api/vssh/sftp/list`

**T5-2 원격 파일 만들기·이름 변경·삭제** (실행 0/11)

- `shared/ssh/sftp.ts`: ✗sftpMkdirWithSession, ✗sftpRenameWithSession, ✗sftpDeleteWithSession (✗removeRecursive)
- `server/vssh/vssh-service.ts`: ✗sftpMkdir, ✗sftpRename, ✗sftpDelete
- `client/sftp/remote-explorer.ts`: ✗moveSftpEntriesToDir, ✗beginSftpInlineRename, ✗createSftpFolderInline, ✗deleteSftpEntries
- API: ✗`POST /api/vssh/sftp/mkdir`, ✗`POST /api/vssh/sftp/rename`, ✗`POST /api/vssh/sftp/delete`

**T5-3 업로드·다운로드** (실행 0/9)

- `shared/ssh/sftp.ts`: ✗sftpReadBufferWithSession, ✗sftpWriteBufferWithSession
- `server/vssh/vssh-service.ts`: ✗sftpReadBuffer, ✗sftpWriteBuffer
- `client/sftp/remote-explorer.ts`: ✗uploadFilesToRemoteDir
- `client/sftp/transfer.ts`: ✗uploadLocalEntryToServerSshRecursive, ✗uploadLocalPathsToRemoteDir, ✗downloadServerSshEntryToLocalRecursive, ✗downloadRemotePathsToLocalDir
- API: ✗`GET /api/vssh/sftp/download`, ✗`POST /api/vssh/sftp/upload`

**T5-4 원격 파일 편집** (실행 0/3)

- `client/sftp/remote-explorer.ts`: ✗openRemoteFileInMainPanel
- `client/vssh/remote-file.ts`: ✗createRemoteFileStageElement, ✗saveRemoteFileTab
- API: ✗`GET /api/vssh/sftp/read-text`, ✗`POST /api/vssh/sftp/write-text`

**T5-5 로컬 PC 파일 화면** (실행 2/25)

- `client/sftp/local-explorer.ts`: ✗isLocalSftpPaneShown, ✗joinHostPath, ✗basenameHostPath, ✗syncLocalSftpPaneVisibility, ✗getSortedVisibleLocalEntries, ✗loadLocalFsDir, ✗beginLocalFsInlineRename, ✗createLocalFsFolderInline, ✗deleteLocalFsEntries, ✗moveLocalFsEntriesToDir, ✗openLocalFileInMainPanel, ✗renderLocalFsEntries (✗commit, ✗onClick×8), initLocalFsColumnResizers (✗done), initSftpDualSplitter (✗done)

#### D1 DBConn > 연결 프로필

**D1-1 프로필 등록·수정·삭제** (실행 7/9)

- `server/dbconn/dbconn-service.ts`: sanitizeProfileForList, getProfileDecrypted, saveProfile, ✗deleteProfile
- `client/dbconn/profile-modal.ts`: testDbProfile, renameDbProfile, deleteDbProfile, openDbProfileModal (✗readPayload)
- API: `POST /api/dbconn/profiles`, ✗`PUT /api/dbconn/profiles/`, ✗`DELETE /api/dbconn/profiles/`, `POST /api/dbconn/profiles/…/connect-info`

**D1-2 폴더 관리** (실행 10/13)

- `server/dbconn/dbconn-service.ts`: ✗addFolder, ✗deleteFolder, moveProfile, moveFolder (remap)
- `client/dbconn/tree.ts`: moveDbTreeItem, createFolderRow (✗onClick, onClick), deleteDbFolder, makeRowDraggable, acceptDropOnFolder, clearDbDropHighlights
- API: `POST /api/dbconn/profiles/…/move`, ✗`POST /api/dbconn/folders`, `POST /api/dbconn/folders/move`, ✗`DELETE /api/dbconn/folders`

**D1-3 연결 URL** (실행 1/3)

- `client/dbconn/url-modal.ts`: copyDbConnectionUrl, ✗parseDbConnectionUrl, ✗openDbUrlModal

**D1-4 연결 테스트·연결·해제** (실행 12/18)

- `server/dbconn/dbconn-service.ts`: ✗resolveTargetProfile, ✗testConnection
- `shared/db/execute.ts`: ✗testDbProfile
- `client/dbconn/tree.ts`: connectDbProfile, disconnectDbProfile, toggleDbProfileExpand, ✗expandDbProfile, dbRpc
- `client/dbconn/session-state.ts`: persistDbConnectionState, ✗restorePendingLocalDbConnections, restoreDbSessionConnections
- `client/dbconn/statusbar.ts`: dbDialectIconPath, closeStatusbarPickerMenu, ✗openStatusbarPickerMenu, getActiveDbProfileId, updateDbStatusbarIndicator, syncDbRowsIndicator, syncDbConnectionSelector
- API: ✗`POST /api/dbconn/test`

#### D2 DBConn > 객체 탐색

**D2-1 트리 표시·검색·선택** (실행 61/61)

- `server/dbconn/dbconn-service.ts`: defaultStore, constructor, readStore, writeStore, listProfiles
- `client/dbconn/tree.ts`: loadDbProfiles, renderDbProfiles, groupMatchingProfiles, renderProfile, createProfileRow, openProfileMenu (onClick×10), renderSchema (visible), renderCategory, createBranchRow, renderRelation, createColumnRow (onClick×2), createObjectRow, dbObjectKey, objectRowClass, iconForObjectKind, handleObjectRowClick, selectObjectRange, toggleObjectSelection, selectOnlyObject, visibleSelectedObjects, openObjectContextMenu, multiObjectMenuItems (onClick×4), objectMenuItems (onClick×10), toggleDbTableColumns
- `client/dbconn/tree-search.ts`: profileMatchesDirectly, catalogMatches, schemaNameMatches, objectMatches
- `server/routes/dbconn-routes.ts`: handleDbconnRoutes
- API: `GET /api/dbconn/profiles`

**D2-2 카탈로그·컬럼 조회** (실행 0/12)

- `server/dbconn/dbconn-service.ts`: ✗getCatalog, ✗getColumns
- `shared/db/catalog.ts`: ✗groupCatalogRows, ✗ensureSchemaBucket, ✗getDbCatalog (✗safeRun)
- `shared/db/table-metadata.ts`: ✗pgReferentialAction, ✗getDbColumns, ✗listTableIndexes (✗addRow), ✗listTableForeignKeys (✗addRow)
- API: ✗`GET /api/dbconn/catalog`, ✗`GET /api/dbconn/columns`

**D2-3 상세 보기** (실행 2/8)

- `server/dbconn/dbconn-service.ts`: ✗getObjectDetail
- `client/dbconn/objects.ts`: openDbObjectDetailModal (renderDetail, ✗pushFks)
- `shared/db/object-detail.ts`: ✗formatBytesText, ✗formatCountText, ✗buildAttributesList, ✗getDbObjectDetail
- API: ✗`POST /api/dbconn/objects/detail`

**D2-4 DDL 추출·쿼리 생성** (실행 5/8)

- `server/dbconn/dbconn-service.ts`: ✗extractObjectsDdl
- `client/dbconn/objects.ts`: extractAndOpenDdl, generateTableDmlQuery
- `shared/db/object-ddl.ts`: buildApproximateTableDdl, ✗extractObjectDdl, ✗extractDbObjectsDdl
- `shared/db/identifiers.ts`: quoteIdentifier, quoteQualified
- API: ✗`POST /api/dbconn/objects/ddl`

**D2-5 객체 삭제** (실행 7/7)

- `server/dbconn/dbconn-service.ts`: dropObjects
- `client/dbconn/objects.ts`: buildClientDropPreviewSql (q, qual), dropDbObjectsWithConfirm
- `shared/db/drop-objects.ts`: buildDropObjectSql, dropDbObjects
- API: `POST /api/dbconn/objects/drop`

#### D3 DBConn > SQL 편집

**D3-1 자동완성 후보** (실행 15/15)

- `client/dbconn/sql-suggestions.ts`: dedupe, keywordsForDialect, functionsForDialect, unquoteIdent, extractCurrentStatement, extractTableRefs, analyzeSqlContext, getSchemaRelations, resolveMatchingTables, findTablesNeedingColumns (addMatch), matchScore, getSqlSuggestions (pushItem, addColumnsForMatches)

**D3-2 자동완성 화면** (실행 1/7)

- `client/dbconn/autocomplete.ts`: ✗extractStatementAtCursor, closeSqlAutocomplete, ✗getTextareaCaretCoords, ✗ensureSqlAutocompleteCatalog, ✗renderSqlSuggestPopup, ✗acceptSqlSuggestion, ✗openSqlAutocomplete

**D3-3 SQL 탭·자동 저장** (실행 5/14)

- `client/dbconn/sql-tabs.ts`: loadDbSqlFiles, ✗ensureInitialSqlTab, ✗flushSaveSqlTab, ✗scheduleSaveSqlTab, addSqlTab, getActiveSqlTab, activateSqlTab, ✗renameSqlTab, ✗closeSqlTab, renderDbSqlTabs (✗onClick×4)

**D3-4 SQL 파일 저장소** (실행 13/15)

- `server/dbconn/sql-store.ts`: sanitizeTitleForFilename, buildSqlFileName (pad), makePreview, constructor, metaPath, readMeta, writeMeta, reconcile, listFiles, createFile, updateFile, ✗setActiveTab, ✗deleteFile, cleanup
- API: `GET /api/dbconn/sql-files`, `POST /api/dbconn/sql-files`, ✗`PUT /api/dbconn/sql-files/active`, `POST /api/dbconn/sql-files/cleanup`, `PUT /api/dbconn/sql-files/`, ✗`DELETE /api/dbconn/sql-files/`

#### D4 DBConn > 쿼리 실행

**D4-1 문장 분리·쓰기 차단** (실행 6/6)

- `shared/db/query.ts`: runDbQuery
- `server/dbconn/dbconn-service.ts`: executeQuery
- `shared/db/sql-text.ts`: stripLeadingSqlComments, isDestructiveOrWriteSql, splitSqlStatements (pushSlice)
- API: `POST /api/dbconn/query`

**D4-2 조회·변경 실행** (실행 4/24)

- `server/dbconn/dbconn-service.ts`: ✗executeWithProfile
- `shared/db/execute.ts`: ✗serializeCellValue, ✗executeWithDbProfile, ✗executeStatementsWithDbProfile
- `shared/db/oracle.ts`: ✗loadOracleDb
- `client/dbconn/query.ts`: selectTop200, executeSql, makeSqlTitle
- `client/dbconn/events.ts`: wireDbconnEvents (✗onClick×11, ✗onSelect×4)

**D4-3 실행 계획** (실행 0/3)

- `shared/db/query.ts`: ✗explainDbQuery
- `server/dbconn/dbconn-service.ts`: ✗explainQuery
- `client/dbconn/query.ts`: ✗runExplainSql
- API: ✗`POST /api/dbconn/explain`

#### D5 DBConn > 결과

**D5-1 결과 표·정렬·탭** (실행 4/11)

- `client/dbconn/results.ts`: setDbResultsVisible, renderDbResultTabs (✗onClick×2), getSortedRows, renderActiveResultTab (✗onMove, ✗onUp, ✗onClick×3)

**D5-2 복사·내보내기** (실행 0/3)

- `client/dbconn/results.ts`: ✗exportActiveDbResult (✗escCsv), ✗copyActiveDbResult

**D5-3 실행 이력** (실행 1/5)

- `client/dbconn/history.ts`: renderDbHistory (✗onClick×4)

#### B1 로컬 브리지 > 실행·보안

**B1-1 토큰 인증·CORS** (실행 10/12)

- `agent/bridge.ts`: createLocalWslBridge (verifyToken, ✗onText, ✗onClose, onText, onClose, start, close)
- `agent/http.ts`: readBodyBuffer, readJsonBody, sendJson, safeTokenEqual
- API: ✗[브리지] `GET /health`

**B1-2 시작·중지·설치 명령** (실행 0/8)

- `agent/index.ts`: ✗getCurrentScriptPath, ✗getInstalledScriptPath, ✗isRunningAsMain, ✗loadOrCreateAgentToken, ✗readRunningPid, ✗stopBackgroundAgent, ✗startBackgroundAgent, ✗shutdown

**B1-3 WebSocket 통신** (실행 6/6)

- `agent/websocket.ts`: encodeWsTextFrame, encodeWsControlFrame, attachRawWebSocket (sendJson, close, processFrames)

#### B2 로컬 브리지 > 터미널

**B2-1 WSL·로컬 셸** (실행 10/13)

- `agent/local-pty.ts`: createPersistentLocalPty (pushOutput, writeInput, resize, attachWs, detachWs, cleanup)
- `agent/wsl-targets.ts`: decodeWslOutput, listLocalTargets, ✗sanitizeDistroName, ✗resolveWslUncRoot, ✗resolveTargetHome, resolveFsPath
- API: [브리지] `GET /api/wsl/distros`, ✗[브리지] `POST /api/wsl/close`

**B2-2 SSH 터미널** (실행 0/8)

- `shared/ssh/persistent-terminal.ts`: ✗createPersistentSshEntry (✗pushOutput, ✗setStatus, ✗writeInput, ✗resize, ✗attachClient, ✗detachClient, ✗destroy)
- API: [브리지] `POST /api/ssh/prepare`, [브리지] `POST /api/ssh/close`

#### B3 로컬 브리지 > 파일

**B3-1 WSL 파일** (실행 2/2)

- `agent/routes/wsl-routes.ts`: handleWslRoutes
- `agent/wsl-files.ts`: listTargetDir
- API: [브리지] `GET /api/fs/list`, [브리지] `POST /api/fs/mkdir`, [브리지] `POST /api/fs/rename`, [브리지] `POST /api/fs/delete`, [브리지] `GET /api/fs/read-text`, [브리지] `POST /api/fs/write-text`, ✗[브리지] `GET /api/fs/download`, ✗[브리지] `POST /api/fs/upload`

**B3-2 로컬 PC 파일** (실행 5/6)

- `agent/host-files.ts`: listHostDrives, resolveHostLocalPath, parentHostLocalPath, listHostLocalDir, ✗openHostExplorer
- `agent/routes/local-fs-routes.ts`: handleLocalFsRoutes
- API: [브리지] `GET /api/local-fs/list`, [브리지] `POST /api/local-fs/mkdir`, [브리지] `POST /api/local-fs/rename`, [브리지] `POST /api/local-fs/delete`, [브리지] `GET /api/local-fs/read-text`, [브리지] `POST /api/local-fs/write-text`, ✗[브리지] `GET /api/local-fs/download`, ✗[브리지] `POST /api/local-fs/upload`, ✗[브리지] `POST /api/local-fs/open-explorer`

**B3-3 로컬↔WSL 전송** (실행 0/0)

- API: [브리지] `POST /api/local-fs/transfer-to-wsl`, [브리지] `POST /api/local-fs/transfer-from-wsl`

**B3-4 로컬↔SSH 전송** (실행 0/2)

- `agent/ssh-transfer.ts`: ✗uploadLocalPathToSshRecursive, ✗downloadSshPathToLocalRecursive
- API: ✗[브리지] `POST /api/local-fs/transfer-to-ssh`, ✗[브리지] `POST /api/local-fs/transfer-from-ssh`

**B3-5 SSH SFTP** (실행 1/1)

- `agent/routes/ssh-routes.ts`: handleSshRoutes
- API: ✗[브리지] `POST /api/ssh/sftp/list`, ✗[브리지] `POST /api/ssh/sftp/mkdir`, ✗[브리지] `POST /api/ssh/sftp/rename`, ✗[브리지] `POST /api/ssh/sftp/delete`, ✗[브리지] `POST /api/ssh/sftp/read-text`, ✗[브리지] `POST /api/ssh/sftp/write-text`, ✗[브리지] `POST /api/ssh/sftp/download`, ✗[브리지] `POST /api/ssh/sftp/upload`

#### B4 로컬 브리지 > DB

**B4-1 브리지 DB 기능** (실행 1/1)

- `agent/routes/db-routes.ts`: handleDbRoutes
- API: ✗[브리지] `POST /api/db/test`, ✗[브리지] `POST /api/db/catalog`, ✗[브리지] `POST /api/db/columns`, [브리지] `POST /api/db/query`, ✗[브리지] `POST /api/db/explain`, ✗[브리지] `POST /api/db/objects/detail`, ✗[브리지] `POST /api/db/objects/ddl`, ✗[브리지] `POST /api/db/objects/drop`
