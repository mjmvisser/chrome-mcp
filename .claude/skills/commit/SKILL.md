---
name: commit
description: Write git commit messages for this repository. Use it when you write a commit message or make a commit.
---

# Commit messages

A request for a commit message is not a request to commit. Run `git commit` only when the user tells you to commit.

## Branches

- Work on the milestone branch `m<N>-<topic>`, created from `main` (D-035).
- Do not commit to `main` directly.
- Do not merge into `main`. The user merges after the milestone checks pass.

## Message format

- Use the Conventional Commits format: `<type>: <subject>`. Types: `feat`, `fix`, `chore`, `docs`, `refactor`, `test`, `style`, `perf`.
- Write the subject in lowercase and in the imperative. Use 72 characters maximum. Do not put a full stop at the end.
- In the body, tell why you made the change. Wrap lines at 72 characters.
- Do not add a co-author line. The hook `.claude/hooks/block-coauthor.sh` blocks a commit with a Co-Authored-By trailer for Claude.
- Write the commit message with a heredoc:

```sh
git commit -F - <<'EOF'
fix: cut and collapse role and aria values from the page

A role or an aria-level value with a newline let a page forge extra
[ref_N] lines in the read_page output.
EOF
```
