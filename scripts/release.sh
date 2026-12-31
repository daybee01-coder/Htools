#!/usr/bin/env bash
set -euo pipefail

# release.sh --snapshot [-- '<경로>'...]  검증 전 Git 트리 ID를 출력한다.
# release.sh --verified-tree '<트리 ID>' ['<커밋 메시지>' -- '<경로>'...]  검증한 트리를 배포한 뒤 커밋하고 푸시한다.

# 배포하면 VSsh 연결이 끊길 수 있다. 호출한 세션이 끝나도 커밋과 푸시까지 진행하도록 분리한다.
if [[ "${1:-}" == --verified-tree && -z "${HTOOLS_RELEASE_DETACHED:-}" ]]; then
  HTOOLS_RELEASE_DETACHED=1 exec setsid --fork --wait bash "${BASH_SOURCE[0]}" "$@"
fi
trap '' HUP PIPE

production=/app/Htools
image=ghcr.io/daybee01-coder/htools:latest
stage=arguments
commit=-
staged=
log=$(mktemp "${TMPDIR:-/tmp}/htools-release.XXXXXX.log")
exec 3>&1 >"$log" 2>&1
trap 'code=$?; if (( code != 0 )); then
  if [[ -n "$staged" ]]; then git -C "$root" reset --quiet || true; fi
  printf "FAIL stage=%s code=%s commit=%s log=%s\n" "$stage" "$code" "$commit" "$log" | tee -a "$log" >&3
else
  rm -f -- "$log"
fi' EXIT

message=
paths=()
others=(':(top)')
mode=${1:-}
case "$mode" in
  --snapshot) shift ;;
  --verified-tree)
    [[ $# -ge 2 && "$2" =~ ^[0-9a-f]{40}([0-9a-f]{24})?$ ]]
    verified_tree=$2
    shift 2
    if (( $# > 0 )); then
      [[ $# -ge 3 && -n "$1" ]]
      message=$1
      shift
    fi
    ;;
  *) exit 1 ;;
esac
if (( $# > 0 )); then
  [[ $# -ge 2 && "$1" == -- ]]
  shift
  for path in "$@"; do
    [[ -n "$path" ]]
    paths+=(":(top,literal)$path")
    others+=(":(top,exclude,literal)$path")
  done
fi

add_release_paths() {
  # 첫 글자부터 glob을 써서 Git이 무시된 디렉터리를 직접 지정한 경로로 처리하지 않게 한다.
  git add -A -- "${paths[@]}" ':(top,exclude,glob)[b]lob/**' ':(top,exclude,glob)[d]ist/**' ':(top,exclude,glob)**/.env*'
}

snapshot_tree() (
  if (( ${#paths[@]} == 0 )); then
    git rev-parse 'HEAD^{tree}'
    return
  fi

  snapshot_dir=$(mktemp -d "${TMPDIR:-/tmp}/htools-release-tree.XXXXXX")
  trap 'rm -rf -- "$snapshot_dir"' EXIT
  objects=$(git rev-parse --path-format=absolute --git-path objects)
  export GIT_INDEX_FILE="$snapshot_dir/index"
  export GIT_OBJECT_DIRECTORY="$snapshot_dir/objects"
  export GIT_ALTERNATE_OBJECT_DIRECTORIES="$objects${GIT_ALTERNATE_OBJECT_DIRECTORIES:+:$GIT_ALTERNATE_OBJECT_DIRECTORIES}"
  mkdir -- "$GIT_OBJECT_DIRECTORY"
  git read-tree HEAD
  add_release_paths
  git write-tree
)

require_verified_tree() {
  local actual_tree=$1
  if [[ "$actual_tree" != "$verified_tree" ]]; then
    printf '검증한 트리와 배포 대상이 다름\n검증: %s\n대상: %s\n' "$verified_tree" "$actual_tree"
    return 1
  fi
}

stage=preflight
cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."
root=$PWD
if [[ "$mode" == --verified-tree ]]; then
  for command in git docker curl flock; do
    command -v "$command"
  done
  [[ "$(git branch --show-current)" == main ]]
  remote=$(git remote get-url --push --all origin)
  case "${remote%.git}" in
    https://github.com/daybee01-coder/Htools|git@github.com:daybee01-coder/Htools|ssh://git@github.com/daybee01-coder/Htools) ;;
    *) exit 1 ;;
  esac
  [[ -f "$production/docker-compose.yml" ]]

  stage=lock
  exec 9<"$production"
  flock --nonblock 9
fi

stage=index
git diff --cached --quiet
# 검증한 작업 폴더와 배포할 커밋이 다르면 중단한다. 남은 파일은 로그에 적힌다.
stage=worktree
remaining=$(git --no-optional-locks status --porcelain --untracked-files=all -- "${others[@]}")
if [[ -n "$remaining" ]]; then
  printf '커밋 대상에 없는 변경:\n%s\n' "$remaining"
  exit 1
fi
if [[ "$mode" == --snapshot ]]; then
  stage=snapshot
  snapshot_tree >&3
  exit 0
fi

# 배포한 뒤 푸시가 거절되지 않도록 인증과 fast-forward 여부를 먼저 확인한다.
stage=push-check
git push --dry-run origin HEAD:refs/heads/main

if (( ${#paths[@]} > 0 )); then
  stage=git-add
  staged=1
  add_release_paths
fi
stage=verified-tree
require_verified_tree "$(git write-tree)"

stage=image-build
# 트리 ID 태그로 운영 이미지의 소스를 찾고, 이전 이미지로 되돌릴 수 있게 한다.
tree_image=${image%:*}:tree-$verified_tree
image_id=$(git archive "$verified_tree" | docker build --quiet --tag "$image" --tag "$tree_image" -)
stage=image-push
docker push "$tree_image"
docker push "$image"

stage=compose-pull
cd -- "$production"
docker compose pull htools
stage=compose-up
docker compose up -d --no-build --wait --wait-timeout 60 htools
stage=verify
[[ "$(docker inspect --format '{{.Image}}' htools)" == "$image_id" ]]
curl --fail --silent --max-time 10 --output /dev/null http://127.0.0.1:3030/api/health
printf '배포 완료: image=%s\n' "$image_id"

cd -- "$root"
# 배포하는 동안 스테이징 영역이나 HEAD가 바뀌었으면 커밋하지 않는다.
stage=verified-tree
require_verified_tree "$(git write-tree)"
# 이미 커밋된 경로만 받았으면 현재 HEAD를 푸시한다.
if ! git diff --cached --quiet; then
  stage=git-commit
  git commit -m "$message" 9>&-
fi
staged=
commit=$(git rev-parse HEAD)
stage=verified-tree
require_verified_tree "$(git rev-parse "$commit^{tree}")"

stage=git-push
git push origin "$commit:refs/heads/main" 9>&-
printf 'OK commit=%s image=%s\n' "$commit" "$image_id" >&3 || true
