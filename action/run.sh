#!/usr/bin/env bash
# The Linopress GitHub Action (../action.yml): runs `linopress plan` or `push`, writes the output to
# the job summary, and keeps the manifest on a branch with a pull request to merge it.
#
# Inputs arrive as INPUT_* environment variables; see action.yml for what each one means.
set -uo pipefail

fail() { echo "::error title=Linopress::$*"; exit 2; }
output() { [[ -n "${GITHUB_OUTPUT:-}" ]] && echo "$1=$2" >>"$GITHUB_OUTPUT"; return 0; }

# --- Which command ----------------------------------------------------------------------------

command="${INPUT_COMMAND:-auto}"
if [[ "$command" == auto ]]; then
  # Publish only what landed on the default branch; everything else (pull requests, other
  # branches, manual runs) gets a plan.
  if [[ "${GITHUB_EVENT_NAME:-}" == push && -n "${DEFAULT_BRANCH:-}" &&
    "${GITHUB_REF:-}" == "refs/heads/$DEFAULT_BRANCH" ]]; then
    command=push
  else
    command=plan
  fi
fi
[[ "$command" == plan || "$command" == push ]] ||
  fail "command must be plan, push or auto, not \"$command\""
output command "$command"

# --- Arguments ----------------------------------------------------------------------------------

args=("$command")
if [[ -n "${INPUT_EDITION:-}" ]]; then args+=("$INPUT_EDITION"); else args+=(--all); fi
[[ -n "${INPUT_TEAM:-}" ]] && args+=(--team "$INPUT_TEAM")
[[ -n "${INPUT_PROJECT:-}" ]] && args+=(--project "$INPUT_PROJECT")
if [[ -n "${INPUT_ARGS:-}" ]]; then
  # -d '': read every line, so a multi-line `args: |` keeps all its flags.
  read -r -d '' -a extra <<<"$INPUT_ARGS" || true
  args+=("${extra[@]}")
fi

if [[ -n "${INPUT_LINEAR_API_KEY:-}" ]]; then
  echo "::add-mask::$INPUT_LINEAR_API_KEY"
  export LINEAR_API_KEY="$INPUT_LINEAR_API_KEY"
fi

# --- The CLI: the project's own install ---------------------------------------------------------

# linopress.config imports linopress-cli/config, and TypeDoc needs the project's dependencies, so
# the project has to be installed. Look up from here, since in a monorepo it may be at the root.
cli=""
dir="$PWD"
stop="${GITHUB_WORKSPACE:-/}"
while :; do
  if [[ -x "$dir/node_modules/.bin/linopress" ]]; then
    cli="$dir/node_modules/.bin/linopress"
    break
  fi
  [[ "$dir" == "$stop" || "$dir" == / ]] && break
  dir="$(dirname "$dir")"
done
[[ -n "$cli" ]] ||
  fail "linopress isn't installed in $PWD. Add linopress-cli to devDependencies and install dependencies (npm ci, pnpm install, ...) before this step."

# --- The manifest branch -------------------------------------------------------------------------

# `push` records which Linear doc each page became in the manifest, and the next push needs that
# record. Instead of committing to the base branch (often protected), the action keeps the latest
# manifest on `linopress/manifest-<base>` and opens a pull request from it. Until that's merged the
# base branch's manifest is stale, so every run first takes the manifest from that branch.
save="${INPUT_SAVE_MANIFEST:-true}"
pathspec="${INPUT_MANIFEST:-:(top,glob)**/.linopress-manifest.json}"
base=""
if [[ "${GITHUB_EVENT_NAME:-}" == pull_request* && -n "${GITHUB_BASE_REF:-}" ]]; then
  base="$GITHUB_BASE_REF"
elif [[ "${GITHUB_REF:-}" == refs/heads/* ]]; then
  base="${GITHUB_REF#refs/heads/}"
fi
mbranch="${base:+linopress/manifest-$base}"
pending="" # sha of the manifest branch, when it exists and isn't merged
repo="${GITHUB_REPOSITORY:-}"
export GH_TOKEN="${INPUT_GITHUB_TOKEN:-${GH_TOKEN:-}}"
has_gh() { command -v gh >/dev/null && [[ -n "$repo" && -n "$GH_TOKEN" ]]; }

# --depth=1 only in a shallow clone: in a full one it would make the repository shallow.
depth=()
[[ "$(git rev-parse --is-shallow-repository 2>/dev/null)" == true ]] && depth=(--depth=1)
if [[ "$save" == true && -n "$mbranch" ]] && git rev-parse --git-dir >/dev/null 2>&1 &&
  git fetch --quiet ${depth[@]+"${depth[@]}"} origin "refs/heads/$mbranch" 2>/dev/null; then
  pending="$(git rev-parse FETCH_HEAD)"
  # A branch whose pull request was merged is stale: the base has that manifest, or a newer one.
  if has_gh && gh pr list --repo "$repo" --head "$mbranch" --base "$base" --state merged \
    --json headRefOid --jq '.[].headRefOid' 2>/dev/null | grep -qx "$pending"; then
    echo "$mbranch (${pending:0:7}) is already merged; using the manifest from $base"
    pending=""
  fi
  if [[ -n "$pending" ]] && git checkout "$pending" -- "$pathspec" 2>/dev/null; then
    git reset --quiet -- "$pathspec"
    echo "Using the manifest from $mbranch (${pending:0:7}), which may not be merged yet"
  fi
fi

# --- Run ----------------------------------------------------------------------------------------

log="$(mktemp)"
echo "linopress ${args[*]}"
"$cli" "${args[@]}" 2>&1 | tee "$log"
status=${PIPESTATUS[0]}

summary() { [[ -n "${GITHUB_STEP_SUMMARY:-}" ]] && echo -e "$*" >>"$GITHUB_STEP_SUMMARY"; return 0; }
# One heading for the job summary and the pull request comment.
if [[ "$command" == plan ]]; then heading="Planned docs updates (Linopress)"; else heading="Published docs updates (Linopress)"; fi
[[ $status -eq 0 ]] || heading="$heading: $command failed, exit $status"
summary "### $heading\n"
summary '````text'
[[ -n "${GITHUB_STEP_SUMMARY:-}" ]] && cat "$log" >>"$GITHUB_STEP_SUMMARY"
summary '````'

# --- Plan comment on the pull request -----------------------------------------------------------

# One comment per pull request, found by its marker and edited on later runs. Pull requests from
# forks get a read-only token, so a failure here warns and leaves the plan in the job summary.
marker="<!-- linopress-plan -->"
comment_plan() {
  local pr="${GITHUB_REF:-}"
  pr="${pr#refs/pull/}"
  pr="${pr%%/*}"
  [[ "$pr" =~ ^[0-9]+$ ]] || return 0
  if ! has_gh; then
    echo "::warning title=Linopress plan comment::Can't comment on the pull request without gh and a token; the plan is in the job summary."
    return 0
  fi

  # GitHub caps a comment at 65536 characters; keep the end of a longer plan.
  local body="$log.comment" limit=60000
  {
    echo "$marker"
    echo "### $heading"
    echo
    [[ $(wc -c <"$log") -le $limit ]] || echo "_Truncated: the full plan is in the job summary._"
    echo '````text'
    tail -c "$limit" "$log"
    echo '````'
    echo
    echo "<sub>Updated on every push to this pull request.</sub>"
  } >"$body"

  local id
  id="$(gh api "repos/$repo/issues/$pr/comments" --paginate \
    --jq ".[] | select(.body | startswith(\"$marker\")) | .id" 2>/dev/null | head -n 1)"
  if [[ -n "$id" ]] &&
    gh api -X PATCH "repos/$repo/issues/comments/$id" -F "body=@$body" >/dev/null 2>"$log.err"; then
    echo "Updated the plan comment on pull request #$pr"
  elif [[ -z "$id" ]] &&
    gh api -X POST "repos/$repo/issues/$pr/comments" -F "body=@$body" >/dev/null 2>"$log.err"; then
    echo "Commented the plan on pull request #$pr"
  else
    cat "$log.err" >&2
    echo "::warning title=Linopress plan comment::Couldn't comment on pull request #$pr; the plan is in the job summary. Grant 'permissions: pull-requests: write' (pull requests from forks can't be commented on)."
  fi
}

if [[ "$command" == plan && "${INPUT_COMMENT:-false}" == true &&
  "${GITHUB_EVENT_NAME:-}" == pull_request* ]]; then
  comment_plan
fi

# --- Save the manifest --------------------------------------------------------------------------

# Runs even when the push failed part-way: the CLI saves the manifest after every change, and
# dropping it would make the next run create the docs it already created again. So a manifest that
# changed but can't be saved fails the job.
lost() {
  echo "::error title=Linopress manifest not saved::$1 The next push will create the Linear docs again."
  status=$((status == 0 ? 1 : status))
}

save_manifest() {
  git rev-parse --git-dir >/dev/null 2>&1 || return 0

  local ignored
  ignored="$(git ls-files --others --ignored --exclude-standard -- "$pathspec")"
  if [[ -n "$ignored" ]]; then
    lost "The manifest is gitignored, so it can't be committed: ${ignored//$'\n'/, }. Remove it from .gitignore."
    return
  fi

  git add -- "$pathspec" 2>/dev/null
  # A manifest the pathspec doesn't match (the config's `manifest` or --manifest renamed it) would
  # look unchanged and be dropped, so say so.
  if [[ -z "$(git ls-files --cached -- "$pathspec")" ]]; then
    echo "::warning title=Linopress manifest not found::No file matches the action's manifest input ($pathspec), so no manifest was saved. If linopress.config sets manifest, or args pass --manifest, set the manifest input to match."
    return
  fi
  # Nothing new since the last save: the manifest branch (or, without one, the base) has it.
  if git diff --cached --quiet "${pending:-HEAD}" -- "$pathspec"; then
    git reset --quiet -- "$pathspec"
    echo "Manifest unchanged; nothing to save."
    return
  fi
  if [[ -z "$mbranch" ]]; then
    git reset --quiet -- "$pathspec"
    lost "Pushed from ${GITHUB_REF:-an unknown ref}, which isn't a branch, so there's nowhere to open the manifest pull request. Run push on a branch."
    return
  fi

  # The manifest branch is always one commit on top of what was just published, so its pull
  # request shows only the manifest change. Force-pushed: it holds no other work.
  if ! git -c user.name="github-actions[bot]" \
    -c user.email="41898282+github-actions[bot]@users.noreply.github.com" \
    commit --quiet --no-verify --allow-empty -m "Update Linopress manifest" -- "$pathspec"; then
    lost "Couldn't commit the manifest."
    return
  fi
  # Push with github-token, not checkout's credentials, so a PAT's pushes trigger workflows. An
  # empty extraheader first clears the one actions/checkout persisted.
  local auth=()
  if [[ -n "${INPUT_GITHUB_TOKEN:-}" ]]; then
    local server="${GITHUB_SERVER_URL:-https://github.com}"
    auth=(-c "http.$server/.extraheader="
      -c "http.$server/.extraheader=AUTHORIZATION: basic $(printf 'x-access-token:%s' "$INPUT_GITHUB_TOKEN" | base64 | tr -d '\n')")
  fi
  if ! git ${auth[@]+"${auth[@]}"} push --quiet --no-verify --force origin "HEAD:refs/heads/$mbranch"; then
    git reset --quiet --soft HEAD~1 && git reset --quiet -- "$pathspec"
    lost "Couldn't push $mbranch. Does the job have 'permissions: contents: write', and may it create that branch?"
    return
  fi
  local sha
  sha="$(git rev-parse HEAD)"
  echo "Saved the manifest to $mbranch: $sha"
  output manifest-branch "$mbranch"

  # Leave the checkout as it was, with the new manifest in the working tree only.
  git reset --quiet --soft HEAD~1
  local same_as_base=false
  git diff --cached --quiet HEAD -- "$pathspec" && same_as_base=true
  git reset --quiet -- "$pathspec"

  # Back to what the base has (e.g. a push undid a pending change): no pull request needed.
  if [[ "$same_as_base" == true ]]; then
    summary "\nSaved the manifest to \`$mbranch\` (${sha:0:7}); it matches \`$base\`."
    # A pull request opened for the earlier change would now be empty: close it.
    local open
    has_gh && open="$(gh pr list --repo "$repo" --head "$mbranch" --base "$base" --state open \
      --json url --jq '.[0].url // empty' 2>/dev/null)"
    if [[ -n "${open:-}" ]] && gh pr close "$open" --repo "$repo" \
      --comment "The manifest matches \`$base\` again, so there's nothing to merge." >/dev/null 2>&1; then
      echo "Closed the manifest pull request, which no longer changes anything: $open"
      summary "Closed $open, which no longer changes anything."
    elif [[ -n "${open:-}" ]]; then
      summary "$open no longer changes anything: close it."
    fi
    return
  fi
  open_pull_request "$sha"
}

open_pull_request() {
  local url=""
  local compare="${GITHUB_SERVER_URL:-https://github.com}/$repo/compare/$base...$mbranch?expand=1"
  if has_gh; then
    url="$(gh pr list --repo "$repo" --head "$mbranch" --base "$base" --state open \
      --json url --jq '.[0].url // empty' 2>/dev/null)"
    if [[ -n "$url" ]]; then
      echo "Updated the open manifest pull request: $url"
    else
      url="$(gh pr create --repo "$repo" --base "$base" --head "$mbranch" \
        --title "Update Linopress manifest" \
        --body "Linopress published docs from \`$base\` and recorded which Linear documents it created or updated in \`.linopress-manifest.json\`. Merge this so \`$base\` has that record. Until then, runs read the manifest from \`$mbranch\`, and later pushes update this pull request." \
        2>"$log.pr")" || url=""
      if [[ -n "$url" ]]; then
        echo "Opened the manifest pull request: $url"
      else
        cat "$log.pr" >&2
      fi
    fi
  fi
  if [[ -n "$url" ]]; then
    output manifest-pr "$url"
    summary "\nThe manifest changed: merge $url to save it to \`$base\`."
  else
    # The manifest is safe on the branch, so this is a warning, not a failure.
    echo "::warning title=Linopress manifest pull request::Couldn't open a pull request for $mbranch. Open it yourself: $compare. To let the action do it, grant 'permissions: pull-requests: write' and allow GitHub Actions to create pull requests (Settings → Actions → General)."
    summary "\nThe manifest changed and is saved on \`$mbranch\`. [Open a pull request]($compare) to merge it."
  fi
}

if [[ "$command" == push && "$save" == true ]]; then
  save_manifest
fi

exit "$status"
