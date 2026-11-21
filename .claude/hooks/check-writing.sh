#!/bin/sh
# Check new text for em dashes and for the literal banned terms in CLAUDE.md.
# PostToolUse (Edit, Write): checks the new text of a .md file.
# Stop: checks the last response.
# Exit 2 sends the message on stderr to Claude.
set -eu

# Keep this list the same as the "Banned terms" list in CLAUDE.md.
# The terms that are banned only in one meaning ("seam", "landscape",
# "synthesize") are not in this list. A text search cannot find the meaning.
# The forms with "’" (U+2019) catch a typographic apostrophe.
terms="load-bearing
realm
testament to
beacon
key insight
it is important to note
it's important to note
it’s important to note
it is worth noting
it's worth noting
it’s worth noting
let us unpack this
let's unpack this
let’s unpack this
doing a lot of work here
game-changing
groundbreaking
revolutionary"

input=$(cat)
event=$(printf '%s' "$input" | jq -r '.hook_event_name')

case $event in
  PostToolUse)
    file=$(printf '%s' "$input" | jq -r '.tool_input.file_path // empty')
    case $file in *.md) ;; *) exit 0 ;; esac
    # Use the file's own git work tree. In a worktree, CLAUDE_PROJECT_DIR
    # still points at the main project root. Git gives the path in the work
    # tree, so a symlink in the path does not matter.
    dir=$(dirname "$file")
    if prefix=$(git -C "$dir" rev-parse --show-prefix 2>/dev/null); then
      root=$(git -C "$dir" rev-parse --show-toplevel)
      rel=$prefix$(basename "$file")
    else
      root=$CLAUDE_PROJECT_DIR
      rel=${file#"$root"/}
    fi
    # CLAUDE.md quotes the banned terms. The records (reference/,
    # docs/SPEC.md, docs/reference/) and third-party skills are not
    # project text.
    case $rel in CLAUDE.md | reference/* | docs/SPEC.md | docs/reference/*) exit 0 ;; esac
    if [ -f "$root/skills-lock.json" ]; then
      for name in $(jq -r '.skills | keys[]' "$root/skills-lock.json"); do
        case $rel in .claude/skills/"$name"/*) exit 0 ;; esac
      done
    fi
    text=$(printf '%s' "$input" | jq -r '.tool_input.new_string // .tool_input.content // empty')
    where="the new text in $rel"
    ;;
  Stop)
    # Check only once. Without this test, a match that must stay would
    # stop Claude from ending its turn.
    [ "$(printf '%s' "$input" | jq -r '.stop_hook_active')" = true ] && exit 0
    text=$(printf '%s' "$input" | jq -r '.last_assistant_message // empty')
    where="your last response"
    ;;
  *) exit 0 ;;
esac

found=""
if printf '%s' "$text" | grep -q -F '—'; then
  found="em dash (—)"
fi
while IFS= read -r term; do
  if printf '%s' "$text" | grep -q -i -w -F -e "$term"; then
    found="${found:+$found, }\"$term\""
  fi
done <<EOF
$terms
EOF

[ -z "$found" ] && exit 0

echo "Writing rules: $where contains $found. Rewrite it. If the match is quoted text, a code block, or a discussion of the rules, keep it." >&2
exit 2
