#!/usr/bin/env bash
# The Linopress GitHub Action (../action.yml): runs `linopress plan` or `push`, writes the output to
# the job summary, and after a push commits the manifest back to the branch.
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
  read -r -a extra <<<"$INPUT_ARGS"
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

# --- Run ----------------------------------------------------------------------------------------

log="$(mktemp)"
echo "linopress ${args[*]}"
"$cli" "${args[@]}" 2>&1 | tee "$log"
status=${PIPESTATUS[0]}

if [[ -n "${GITHUB_STEP_SUMMARY:-}" ]]; then
  {
    if [[ $status -eq 0 ]]; then echo "### Linopress $command"; else echo "### Linopress $command failed (exit $status)"; fi
    echo
    echo '````text'
    cat "$log"
    echo '````'
  } >>"$GITHUB_STEP_SUMMARY"
fi

# --- Commit the manifest back -------------------------------------------------------------------

# Runs even when the push failed part-way: the CLI saves the manifest after every change, and
# dropping it would make the next run create the docs it already created again. So a manifest that
# changed but can't be committed fails the job.
lost() {
  echo "::error title=Linopress manifest not saved::$1 The next push will create the Linear docs again."
  status=$((status == 0 ? 1 : status))
}

commit_manifest() {
  git rev-parse --git-dir >/dev/null 2>&1 || return 0

  local ignored
  ignored="$(git ls-files --others --ignored --exclude-standard -- "$INPUT_MANIFEST")"
  if [[ -n "$ignored" ]]; then
    lost "The manifest is gitignored, so it can't be committed: ${ignored//$'\n'/, }. Remove it from .gitignore."
    return
  fi

  git add -- "$INPUT_MANIFEST" 2>/dev/null
  if git diff --cached --quiet -- "$INPUT_MANIFEST"; then
    echo "Manifest unchanged; nothing to commit."
    return
  fi
  if [[ "${GITHUB_REF:-}" != refs/heads/* ]]; then
    lost "Pushed from ${GITHUB_REF:-an unknown ref}, which isn't a branch, so the manifest can't be committed back. Run push on a branch."
    return
  fi
  local branch="${GITHUB_REF#refs/heads/}"

  if ! git -c user.name="github-actions[bot]" \
    -c user.email="41898282+github-actions[bot]@users.noreply.github.com" \
    commit --quiet -m "Update Linopress manifest [skip ci]" -- "$INPUT_MANIFEST"; then
    lost "Couldn't commit the manifest."
    return
  fi

  # Another commit may have landed on the branch since checkout: rebase onto it and retry.
  local attempt
  for attempt in 1 2 3; do
    if git push --quiet origin "HEAD:refs/heads/$branch" 2>"$log.push"; then
      local sha
      sha="$(git rev-parse HEAD)"
      echo "Committed the manifest to $branch: $sha"
      output manifest-commit "$sha"
      [[ -n "${GITHUB_STEP_SUMMARY:-}" ]] &&
        echo -e "\nCommitted the manifest to \`$branch\` (${sha:0:7})." >>"$GITHUB_STEP_SUMMARY"
      return
    fi
    if [[ $attempt -lt 3 ]]; then
      echo "$branch moved since checkout; rebasing the manifest commit and retrying"
      git pull --quiet --rebase origin "$branch" || break
    fi
  done
  cat "$log.push" >&2
  lost "Couldn't push the manifest to $branch. Does the job have 'permissions: contents: write', and may it push to $branch?"
}

if [[ "$command" == push && "${INPUT_COMMIT_MANIFEST:-true}" == true ]]; then
  commit_manifest
fi

exit "$status"
