# Htools 배포와 Git 작업

## 담당과 지시 전달

메인 에이전트는 사용자가 운영 배포, Git 커밋, Git 롤백, Git 푸시, Git 풀을 지시할 때마다 `htools-release`에 원문과 관련 맥락을 전달한다. 대상 경로, 제외 범위, 커밋 메시지, 커밋 ID 등 사용자가 지정한 값도 전달한다. 배포 에이전트가 원문을 해석해 어떤 명령을 실행할지 결정한다. 메인은 직접 실행하거나 임시 스크립트로 대체하지 않는다.

- “운영 배포만”은 이미지 교체와 상태 확인까지 진행한다. “커밋만”은 로컬 커밋까지, “푸시만”은 현재 커밋 전송까지 진행한다. “정리”나 상태 질문에는 Git 작업을 추가하지 않는다.
- “커밋하고 푸시”는 커밋 성공 후 별도 푸시 명령을 실행한다. 여러 작업 중 실패한 단계가 있으면 중단한다. 메인은 원인과 해결 방안을 보고하고 사용자 결정에 따라 같은 담당에게 실패한 단계부터 다시 요청한다.
- 대상이나 순서가 모호하면 배포 에이전트가 필요한 정보를 메인에 알리고, 메인이 사용자에게 확인한다. 명령을 임의로 추가하거나 사용자가 제외한 단계를 실행하지 않는다.
- 검증과 권한 상승이 필요한 검증 재시도는 `test-runner`가 담당한다. 검증 결과 해석과 사용자 보고는 메인이 맡는다.

## 배포 에이전트의 명령

Codex와 Claude의 `htools-release`는 저장소 루트에서 한 번에 한 작업을 실행한다. Git 작업에는 Docker, 운영 디렉터리, 배포 트리 ID가 필요하지 않다.

| 요청 | 명령 |
| --- | --- |
| HEAD의 배포 트리 확인 | `bash scripts/release.sh --snapshot` |
| 지정 경로를 포함한 배포 트리 확인 | `bash scripts/release.sh --snapshot -- '<경로>' ...` |
| 운영 배포 | `bash scripts/release.sh --deploy '<검증한 트리 ID>' [-- '<경로>' ...]` |
| 지정한 파일만 커밋 | `bash scripts/release.sh --commit '<메시지>' -- '<경로>' ...` |
| 스테이징한 내용만 커밋 | `bash scripts/release.sh --commit-staged '<메시지>'` |
| Git 롤백 | `bash scripts/release.sh --rollback '<되돌릴 커밋>'` |
| Git 푸시 | `bash scripts/release.sh --push` |
| Git 풀 | `bash scripts/release.sh --pull` |

경로 커밋은 대상 경로에 스테이징한 내용이 있으면 중단하고 다른 경로의 스테이징은 유지한다. 스테이징 전체 커밋은 사용자가 그 범위를 지정한 경우에만 실행한다. `blob/`, `dist/`, `.env*`는 커밋하지 않는다.

Git 롤백은 지정한 커밋 하나의 변경을 `git revert --no-commit`으로 취소한다. 추적 중인 파일과 인덱스가 깨끗해야 한다. 결과는 스테이징에 남으며 HEAD와 원격 브랜치는 그대로다. 커밋까지 요청받았을 때만 이어서 `--commit-staged`를 실행한다. 충돌하면 상태를 보고하고 중단한다. 강제 초기화나 이력 삭제로 대체하지 않는다.

푸시와 풀은 현재 브랜치와 `origin`의 같은 이름의 브랜치 사이에서만 실행한다. 풀은 fast-forward만 허용하며 자동 병합, 리베이스, 임시 저장을 하지 않는다. 저장소는 [daybee01-coder/Htools](https://github.com/daybee01-coder/Htools)다.

## 운영 배포 순서

1. 메인이 사용자 지시와 배포 범위를 전달한다. 배포 에이전트는 `--snapshot`으로 검증 대상의 트리 ID를 먼저 반환한다. 지정하지 않은 변경이나 미추적 파일, 기존 스테이징이 있으면 중단한다.
2. 메인은 `test-runner`에 `npm run verify -- --release`를 맡긴다. 현재 운영 이미지의 트리와 비교하며 종료 코드 2는 [검증 경로](verification.md)에 따른다. 문서만 변경하면 메인이 문서와 링크를 확인한다.
3. 검증 통과 후 메인은 배포 에이전트에 트리 ID와 검증 결과, 원래의 대상 경로와 지시를 전달한다. `--deploy`는 임시 인덱스에서 다시 계산한 트리가 다르면 `stage=verified-tree`에서 중단한다. 대상이 바뀌면 다시 검증한다.
4. 배포는 로컬 `main`에서 진행한다. 검증한 트리로 이미지를 빌드해 GHCR의 `tree-<트리 ID>`와 `latest`를 갱신한다. 운영 디렉터리 `/app/Htools`에서 Compose로 교체하고 실행 이미지 ID와 `http://127.0.0.1:3030/api/health`를 확인한다. Git 커밋·푸시 없이 종료한다.
5. 완료한 명령별로 `OK action=...` 또는 `FAIL stage=... code=... log=...`를 보고한다. 실패하면 메인이 해당 로그에서 원인을 확인한다. `compose-up` 이후 연결이 끊기거나 실패한 경우 실행 중인 이미지와 상태를 먼저 확인한다. 이미 성공한 단계를 무조건 반복하지 않는다.

운영 데이터 경로는 `/data/htools`이며 운영 설정은 `docker-compose.yml`과 `.env.production`을 사용한다. 저장소의 Compose 파일도 운영과 같은 컨테이너 이름, 포트, 데이터 경로를 쓰므로 로컬 테스트에서 실행하지 않는다.

## 이전 이미지로 되돌리기

사용자가 운영 이미지를 되돌리라고 지정한 경우에만 이 절차를 사용한다. Git 롤백 요청으로 운영 컨테이너를 교체하지 않는다. 되돌릴 커밋의 트리 ID는 `git rev-parse '<커밋>^{tree}'`로 확인한다. `tree-` 태그가 없는 이전 이미지는 로컬의 `rollback-*` 태그를 사용한다.

```bash
image=ghcr.io/daybee01-coder/htools
docker pull "$image:tree-<트리 ID>"   # rollback-* 태그는 로컬에만 있으므로 생략
docker tag "$image:tree-<트리 ID>" "$image:latest"
cd /app/Htools && docker compose up -d --no-build --pull never --wait htools
```

GHCR의 `latest`는 바뀌지 않으므로, 다음 배포 전에 운영에서 `docker compose pull`을 실행하면 롤백이 풀린다.
