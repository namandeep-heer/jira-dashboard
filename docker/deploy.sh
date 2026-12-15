#!/usr/bin/env bash
# Build and replace the jira-dashboard container.
# Windows: Git Bash or WSL. Linux: bash.
#   bash docker/deploy.sh

set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

IMAGE="jira-dashboard:latest"
CONTAINER="jira-dashboard"
export HOST_UID="$(id -u)"
export HOST_GID="$(id -g)"
if [[ -z "${TZ:-}" ]]; then
  if [[ -r /etc/timezone ]]; then
    TZ="$(tr -d '[:space:]' < /etc/timezone)"
  elif [[ -L /etc/localtime ]]; then
    TZ="$(readlink -f /etc/localtime 2>/dev/null || readlink /etc/localtime)"
    TZ="${TZ#*zoneinfo/}"
  fi
fi
export TZ="${TZ:-UTC}"
IGNORE_BAK="${TMPDIR:-/tmp}/jira-dashboard-dockerignore.bak"
HAD_IGNORE=0
swapped=0

if ! command -v docker >/dev/null 2>&1; then
  echo "Docker is not on PATH. Start Docker and try again."
  exit 1
fi

restore_ignore() {
  if [[ "$swapped" -eq 0 ]]; then
    return 0
  fi
  swapped=0
  rm -f "$ROOT/.dockerignore"
  if [[ "$HAD_IGNORE" -eq 1 ]]; then
    mv -f "$IGNORE_BAK" "$ROOT/.dockerignore"
  fi
}

trap restore_ignore EXIT

echo
echo "Building $IMAGE"
echo

if [[ -f "$ROOT/.dockerignore" ]]; then
  mv -f "$ROOT/.dockerignore" "$IGNORE_BAK"
  HAD_IGNORE=1
fi
swapped=1
cp -f "$ROOT/docker/.dockerignore" "$ROOT/.dockerignore"

set +e
docker build -f docker/Dockerfile -t "$IMAGE" .
build_err=$?
set -e
restore_ignore
trap - EXIT

if [[ "$build_err" -ne 0 ]]; then
  echo
  echo "Build failed."
  exit "$build_err"
fi

echo
echo "Replacing $CONTAINER if it is already there"
echo

if docker container inspect "$CONTAINER" >/dev/null 2>&1; then
  echo "Stopping $CONTAINER"
  docker stop "$CONTAINER"
  echo "Removing $CONTAINER"
  docker rm "$CONTAINER"
else
  echo "No existing $CONTAINER container."
fi

docker compose -f docker/docker-compose.yml -p jira-dashboard down --remove-orphans >/dev/null 2>&1 || true

ensure_writable() {
  local dir="$1"
  local blocked=""
  mkdir -p "$dir"
  if [[ -w "$dir" ]]; then
    blocked="$(find "$dir" ! -writable -print -quit 2>/dev/null || true)"
    if [[ -z "$blocked" ]]; then
      return 0
    fi
  fi
  echo "Making $dir writable for this user"
  docker run --rm --user root --entrypoint chown \
    -v "$dir:/mnt" \
    "$IMAGE" \
    -R "$HOST_UID:$HOST_GID" /mnt
}

ensure_writable "$ROOT/config"
ensure_writable "$ROOT/data"

echo
echo "Starting $CONTAINER"
echo

docker compose -f docker/docker-compose.yml -p jira-dashboard up -d --no-build --force-recreate

echo
# Git Bash rewrites arguments that start with /. Keep the filter path literal.
MSYS_NO_PATHCONV=1 docker ps --filter "name=^/${CONTAINER}$" --format "table {{.Names}}\t{{.Status}}\t{{.Ports}}"
echo
echo "Dashboard: http://localhost:3131"
