# Htools 배포

- 저장소는 [daybee01-coder/Htools](https://github.com/daybee01-coder/Htools)다. Git 푸시와 운영 배포는 별도다. 배포를 요청받으면 운영 배포, 커밋, 푸시 순서로 진행한다.
- 운영 위치는 `/app/Htools`, 포트는 3030, 데이터 디렉터리는 `/data/htools`다. 운영 설정은 `docker-compose.yml`과 `.env.production`을 사용한다.
- 저장소의 `docker-compose.yml`도 운영과 같은 컨테이너 이름, 포트, 데이터 경로를 사용한다. 로컬 테스트에서는 실행하지 않는다.

사용자가 운영 배포를 요청하면 상위 에이전트는 개발 기록을 포함해 커밋할 파일을 준비하고, 검증을 시작하기 전에 저장소 루트에서 배포할 Git 트리 ID를 기록한다. `--snapshot`은 커밋할 변경의 트리 ID를 임시 Git 인덱스에서 계산한다.

```bash
# 커밋할 변경의 트리 ID 확인
bash scripts/release.sh --snapshot -- '<경로1>' '<경로2>'
# 이미 커밋한 현재 HEAD의 트리 ID 확인
bash scripts/release.sh --snapshot
```

운영에 배포된 트리와 비교해 이번 배포에 들어가는 변경을 확인한다. 커밋됐지만 아직 배포되지 않은 변경도 나온다. 새 파일은 `git status --short`로 함께 확인한다.

```bash
deployed=$(docker image inspect --format '{{join .RepoTags "\n"}}' "$(docker inspect --format '{{.Image}}' htools)" | sed -n 's/.*:tree-//p')
git diff --name-only "${deployed:?운영 트리를 찾을 수 없음}" --
```

[검증 경로](verification.md#테스트-범위-선택)에 따라 변경 기능과 공통 코드의 영향을 받는 중분류를 고르고 실행 명령을 `test-runner`에게 전달한다. 트리 ID가 여러 개 나오거나 운영과의 차이를 확인할 수 없으면 사용자에게 알리고 전체 검증 여부를 묻는다. 배포 대상에 문서 변경만 있으면 상위 에이전트가 문서 검증을 직접 한다.

선택한 검증을 통과하면 같은 명령으로 트리 ID를 다시 확인한다. ID가 달라졌으면 새 트리를 검증한다. ID가 같으면 `htools-release`에 트리 ID와 검증한 중분류, 실행 결과를 전달한다. 변경을 커밋할 때는 커밋 메시지와 스냅샷에 지정한 경로도 함께 전달한다.

`htools-release`는 Claude(`.claude/agents/`)와 Codex(`.codex/agents/`)에 모두 있다. 에이전트는 운영 호스트의 저장소 루트에서 아래 명령 중 하나만 실행한다. 로컬 `main`과 비어 있는 Git 스테이징 영역이 필요하다.

```bash
# 변경을 배포한 뒤 커밋하고 푸시
bash scripts/release.sh --verified-tree '<검증한 트리 ID>' '<커밋 메시지>' -- '<경로1>' '<경로2>'
# 이미 커밋한 현재 HEAD를 배포한 뒤 푸시
bash scripts/release.sh --verified-tree '<검증한 트리 ID>'
```

지정하지 않은 변경이나 미추적 파일이 있으면 `stage=worktree`로 중단한다. 배포 전에 `git push --dry-run`으로 푸시할 수 있는지 확인하고, 스테이징한 트리를 검증 당시의 ID와 대조한다. 트리가 다르면 `stage=verified-tree`로 중단한다.

확인을 통과한 트리로 GHCR 이미지를 빌드하고 `latest`와 `tree-<트리 ID>` 태그로 푸시한 뒤, 운영 Compose에서 이미지를 받아 기동한다. 실행 이미지와 `http://127.0.0.1:3030/api/health`를 확인한 다음에만 커밋하고, 커밋의 트리를 다시 대조한 뒤 `origin/main`에 푸시한다. 배포로 VSsh 연결이 끊겨도 스크립트는 별도 세션에서 끝까지 진행한다. 결과를 받지 못했으면 `git status -sb`와 `git log -1`로 커밋과 푸시 여부를 확인한다.

결과는 `OK commit=<SHA> image=<이미지 ID>` 또는 `FAIL stage=<단계> code=<종료 코드> commit=<SHA 또는 -> log=<로그 경로>` 한 줄이다. 실패하면 상위 에이전트가 로그에서 원인을 확인한다. `commit=-`이면 커밋 전에 실패한 것이며 변경은 작업 폴더에 남고 스테이징은 해제된다. 외부 문제였다면 같은 명령으로 재시도한다. `compose-up` 이후 단계에서 실패했다면 운영에는 이미 새 이미지가 떠 있을 수 있으므로 운영 상태부터 확인한다. 커밋 후 푸시만 실패했다면 그 커밋이 현재 HEAD인지 확인하고, 기존 트리 ID로 `--verified-tree`만 전달해 재시도한다. 배포 대상 파일을 수정했다면 새 트리를 검증하고 커밋한다.

## 이전 이미지로 되돌리기

사용자가 롤백을 요청했을 때만 실행한다. 되돌릴 커밋의 트리 ID는 `git rev-parse '<커밋>^{tree}'`로 확인한다. `tree-` 태그가 없는 이전 이미지는 로컬의 `rollback-*` 태그를 사용한다.

```bash
image=ghcr.io/daybee01-coder/htools
docker pull "$image:tree-<트리 ID>"   # rollback-* 태그는 로컬에만 있으므로 생략
docker tag "$image:tree-<트리 ID>" "$image:latest"
cd /app/Htools && docker compose up -d --no-build --pull never --wait htools
```

GHCR의 `latest`는 바뀌지 않으므로, 다음 배포 전에 운영에서 `docker compose pull`을 실행하면 롤백이 풀린다.
