# Htools 배포

- 저장소는 [daybee01-coder/Htools](https://github.com/daybee01-coder/Htools)다. Git 푸시와 운영 배포는 별도다.
- 운영 위치는 `/app/Htools`, 포트는 3030, 데이터 디렉터리는 `/data/htools`다. 운영 설정은 `docker-compose.yml`과 `.env.production`을 사용한다.
- 저장소의 `docker-compose.yml`도 운영과 같은 컨테이너 이름, 포트, 데이터 경로를 사용한다. 로컬 테스트에서는 실행하지 않는다.

사용자가 운영 배포를 요청하면 상위 에이전트는 개발 기록을 포함해 커밋할 파일을 준비하고, 검증을 시작하기 전에 저장소 루트에서 배포할 Git 트리 ID를 기록한다. `--snapshot`은 커밋할 변경의 트리 ID를 임시 Git 인덱스에서 계산한다.

```bash
# 커밋할 변경의 트리 ID 확인
bash scripts/release.sh --snapshot -- '<경로1>' '<경로2>'
# 이미 커밋한 현재 HEAD의 트리 ID 확인
bash scripts/release.sh --snapshot
```

[배포 전 검증](verification.md)을 통과하면 같은 명령으로 트리 ID를 다시 확인한다. ID가 달라졌으면 새 트리를 검증한다. ID가 같으면 `htools-release`에 트리 ID와 검증 결과를 전달한다. 변경을 커밋할 때는 커밋 메시지와 스냅샷에 지정한 경로도 함께 전달한다.

`htools-release`는 Claude(`.claude/agents/`)와 Codex(`.codex/agents/`)에 모두 있다. 에이전트는 운영 호스트의 저장소 루트에서 아래 명령 중 하나만 실행한다. 로컬 `main`과 비어 있는 Git 스테이징 영역이 필요하다.

```bash
# 변경을 커밋하고 배포
bash scripts/release.sh --verified-tree '<검증한 트리 ID>' '<커밋 메시지>' -- '<경로1>' '<경로2>'
# 이미 커밋한 현재 HEAD를 배포
bash scripts/release.sh --verified-tree '<검증한 트리 ID>'
```

지정하지 않은 변경이나 미추적 파일이 있으면 `stage=worktree`로 중단한다. 스테이징한 트리를 검증 당시의 ID와 대조한 뒤 커밋하고, 푸시 직전에 실제 커밋의 트리를 다시 대조한다. 트리가 다르면 `stage=verified-tree`로 중단한다. 확인을 통과한 커밋은 `origin/main`에 푸시한다. 해당 커밋으로 GHCR 이미지를 빌드하고 푸시한 뒤, 운영 Compose에서 이미지를 받아 기동한다. 실행 이미지와 `http://127.0.0.1:3030/api/health`를 확인한다.

결과는 `OK commit=<SHA> image=<이미지 ID>` 또는 `FAIL stage=<단계> code=<종료 코드> commit=<SHA 또는 -> log=<로그 경로>` 한 줄이다. 실패하면 상위 에이전트가 로그에서 원인을 확인한다. 커밋 후 외부 문제로 실패했다면 그 커밋이 현재 HEAD인지 확인하고, 기존 트리 ID로 `--verified-tree`만 전달해 재시도한다. 배포 대상 파일을 수정했다면 새 트리를 검증하고 커밋한다.
