#!/bin/sh
# Block a git commit command whose message gives Claude as a co-author.
# PreToolUse (Bash): checks the command text, which includes -m text and
# heredocs. It cannot see a message in a file that -F or -t gives.
# Exit 2 blocks the command and sends the message on stderr to Claude.
set -eu

command=$(jq -r '.tool_input.command // empty')

printf '%s\n' "$command" | grep -q -E 'git[[:space:]].*commit' || exit 0
printf '%s\n' "$command" |
  grep -q -i -E 'co-authored-by:.*(claude|anthropic)' || exit 0

echo "Commit rules: do not add a Co-Authored-By trailer for Claude. Remove the trailer and run the commit again." >&2
exit 2
