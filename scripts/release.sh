#!/usr/bin/env bash
set -euo pipefail

# 한 번에 한 작업만 실행한다. 사용법은 docs/deployment.md에 있다.
# 운영 교체로 VSsh 연결이 끊겨도 상태 확인까지 끝낸다.
if [[ ${1:-} == --deploy && -z ${HTOOLS_RELEASE_DETACHED:-} ]]; then
  HTOOLS_RELEASE_DETACHED=1 exec setsid --fork --wait bash "${BASH_SOURCE[0]}" "$@"
fi
trap '' HUP PIPE
cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."
production=/app/Htools
image=ghcr.io/daybee01-coder/htools:latest
stage=arguments
log=$(mktemp "${TMPDIR:-/tmp}/htools-release.XXXXXX.log")
exec 3>&1 >"$log" 2>&1

finish() {
  local code=$?
  if (( code != 0 )); then
    printf 'FAIL stage=%s code=%s log=%s\n' "$stage" "$code" "$log" >&3
  fi
}
trap finish EXIT

paths=()
others=(':(top)')
exclude=(':(top,exclude,glob)[b]lob/**' ':(top,exclude,glob)[d]ist/**' ':(top,exclude,glob)**/.env*' ':(top,exclude,glob)**/.env*/**')
parse_paths() {
  [[ $# -ge 2 && "$1" == -- ]]
  shift
  for path in "$@"; do
    [[ -n "$path" && "$path" != /* && "/$path/" != */../* ]]
    # "."은 저장소 루트를 뜻한다. 그 외 경로는 와일드카드 없이 처리한다.
    [[ "$path" != . ]] || path=
    paths+=(":(top,literal)$path")
    others+=(":(top,exclude,literal)$path")
  done
}

check_snapshot_scope() {
  stage=index
  git diff --cached --quiet
  stage=worktree
  local remaining
  remaining=$(git --no-optional-locks status --porcelain --untracked-files=all -- "${others[@]}")
  if [[ -n "$remaining" ]]; then
    printf '배포 대상에 없는 변경:\n%s\n' "$remaining"
    return 1
  fi
}

# 실제 인덱스를 건드리지 않는다. 배포한 트리 객체는 이후 --release 비교에 사용한다.
snapshot_tree() (
  if (( ${#paths[@]} == 0 )); then
    git rev-parse 'HEAD^{tree}'
    return
  fi
  snapshot_dir=$(mktemp -d "${TMPDIR:-/tmp}/htools-release-tree.XXXXXX")
  trap 'rm -rf -- "$snapshot_dir"' EXIT
  export GIT_INDEX_FILE="$snapshot_dir/index"
  if [[ "$mode" == --snapshot ]]; then
    objects=$(git rev-parse --path-format=absolute --git-path objects)
    export GIT_OBJECT_DIRECTORY="$snapshot_dir/objects"
    export GIT_ALTERNATE_OBJECT_DIRECTORIES="$objects${GIT_ALTERNATE_OBJECT_DIRECTORIES:+:$GIT_ALTERNATE_OBJECT_DIRECTORIES}"
    mkdir -- "$GIT_OBJECT_DIRECTORY"
  fi
  git read-tree HEAD
  git add -A -- "${paths[@]}" "${exclude[@]}"
  git write-tree
)

require_verified_tree() {
  local actual_tree=$1
  if [[ "$actual_tree" != "$verified_tree" ]]; then
    printf '검증한 트리와 배포 대상이 다름\n검증: %s\n대상: %s\n' "$verified_tree" "$actual_tree"
    return 1
  fi
}

deploy() {
  stage=preflight
  [[ "$(git branch --show-current)" == main ]]
  [[ -f "$production/docker-compose.yml" ]]
  stage=lock
  exec 9<"$production"
  flock --nonblock 9
  check_snapshot_scope
  stage=verified-tree
  local actual_tree tree_image image_id
  actual_tree=$(snapshot_tree)
  require_verified_tree "$actual_tree"

  stage=image-build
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
  printf 'OK action=deploy tree=%s image=%s\n' "$verified_tree" "$image_id" >&3
}

commit_paths() {
  stage=index
  # 대상 경로에 기존 스테이징이 있으면 덮어쓰지 않는다.
  git diff --cached --quiet -- "${paths[@]}" "${exclude[@]}"
  stage=git-add
  git add -A -- "${paths[@]}" "${exclude[@]}"
  stage=git-commit
  if ! git commit --only -m "$message" -- "${paths[@]}" "${exclude[@]}"; then
    git restore --staged -- "${paths[@]}" "${exclude[@]}"
    return 1
  fi
  printf 'OK action=commit commit=%s\n' "$(git rev-parse HEAD)" >&3
}

mode=${1:-}
[[ $# -gt 0 ]]
shift
case "$mode" in
  --snapshot)
    if (( $# )); then parse_paths "$@"; fi
    check_snapshot_scope
    stage=snapshot
    snapshot_tree >&3
    ;;
  --deploy)
    [[ $# -gt 0 && "$1" =~ ^[0-9a-f]{40}([0-9a-f]{24})?$ ]]
    verified_tree=$1
    shift
    if (( $# )); then parse_paths "$@"; fi
    deploy
    ;;
  --commit)
    [[ $# -ge 3 && -n "$1" ]]
    message=$1
    shift
    parse_paths "$@"
    commit_paths
    ;;
  --commit-staged)
    [[ $# == 1 && -n "$1" ]]
    stage=index
    git diff --cached --quiet --no-renames -- ':(top,glob)blob/**' ':(top,glob)dist/**' ':(top,glob)**/.env*' ':(top,glob)**/.env*/**'
    stage=git-commit
    git commit -m "$1"
    printf 'OK action=commit commit=%s\n' "$(git rev-parse HEAD)" >&3
    ;;
  --rollback)
    [[ $# == 1 && -n "$1" ]]
    stage=git-rollback
    target=$(git rev-parse --verify --end-of-options "$1^{commit}")
    git diff --cached --quiet
    git diff --quiet
    git revert --no-commit "$target"
    printf 'OK action=rollback target=%s head=%s\n' "$target" "$(git rev-parse HEAD)" >&3
    ;;
  --push|--pull)
    [[ $# == 0 ]]
    stage=branch
    branch=$(git symbolic-ref --short HEAD)
    if [[ "$mode" == --push ]]; then
      stage=git-push
      git push --no-follow-tags origin "HEAD:refs/heads/$branch"
    else
      stage=git-pull
      git pull --ff-only --no-rebase --no-autostash origin "refs/heads/$branch"
    fi
    printf 'OK action=%s branch=%s commit=%s\n' "${mode#--}" "$branch" "$(git rev-parse HEAD)" >&3
    ;;
  *) exit 1 ;;
esac
