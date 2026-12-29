#!/usr/bin/env bash
# Every e2e shard starts the same `next build`; the first one that finishes shares it.
#
# The time of a build depends on the machine that GitHub gives (127 to 267 s measured), so the
# shards take the fastest one instead of waiting for the slowest. The own build stops only after a
# finished one is downloaded and complete: when the API, the download or the other shard fails,
# this shard ends its own build as before. A build that fails, fails its shard.
#
# The result lives only in this attempt of this run. No cache is written.
# Output: packed=true when the workflow must upload $RUNNER_TEMP/shared-build/next.tar.zst.
set -uo pipefail

# No build has finished before this time; do not spend API calls earlier.
first_look=${FIRST_LOOK:-120}
prefix="next-build-$GITHUB_RUN_ATTEMPT-"
dir="$RUNNER_TEMP/shared-build"
mkdir -p "$dir"

start=$(date +%s)
browser=
if [ "${BROWSER:-false}" = true ]; then
  # No --with-deps: the runner image already has the system libraries of Chromium.
  npx playwright install chromium > "$dir/browser.log" 2>&1 &
  browser=$!
fi
browser_ready() {
  [ -z "$browser" ] || wait "$browser" || npx playwright install chromium
}
setsid npm run build &
build=$!

fetch_shared() {
  local id
  id=$(gh api "repos/$GITHUB_REPOSITORY/actions/runs/$GITHUB_RUN_ID/artifacts?per_page=100" \
    --jq "[.artifacts[] | select(.expired == false and (.name | startswith(\"$prefix\")))][0].id // empty") || return 1
  [ -n "$id" ] || return 1
  rm -rf "$dir/incoming" && mkdir -p "$dir/incoming"
  gh api "repos/$GITHUB_REPOSITORY/actions/artifacts/$id/zip" > "$dir/incoming/build.zip" || return 1
  unzip -q "$dir/incoming/build.zip" -d "$dir/incoming" || return 1
  tar -I zstd -xf "$dir/incoming/next.tar.zst" -C "$dir/incoming" || return 1
  [ -s "$dir/incoming/.next/BUILD_ID" ]
}

while kill -0 "$build" 2> /dev/null; do
  if [ "${SHARDS:-1}" -gt 1 ] && [ $(($(date +%s) - start)) -ge "$first_look" ] && fetch_shared; then
    # Only the process group that this script started.
    kill -TERM -- "-$build" 2> /dev/null
    for _ in 1 2 3 4 5; do kill -0 -- "-$build" 2> /dev/null || break; sleep 1; done
    kill -KILL -- "-$build" 2> /dev/null
    wait "$build" 2> /dev/null
    rm -rf .next && mv "$dir/incoming/.next" .next || exit 1
    echo "Used the build of another shard after $(($(date +%s) - start)) s"
    browser_ready
    exit $?
  fi
  sleep 4
done

wait "$build" || exit $?
echo "Own build finished after $(($(date +%s) - start)) s"
if [ "${SHARDS:-1}" -gt 1 ] && tar -I 'zstd -T0 -3' --exclude=.next/cache -cf "$dir/next.tar.zst" .next; then
  echo "packed=true" >> "$GITHUB_OUTPUT"
fi
browser_ready
