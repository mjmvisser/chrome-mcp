---
name: commit
description: Write git commit messages for this repository. Use it when you write a commit message or make a commit.
---

# Commit messages

A request for a commit message is not a request to commit. Run `git commit` only when the user tells you to commit.

## Branches

- Put the work for one plan in `plans/` on its own branch, created from `main` (D-145).
- Commit other changes directly on `main`, or on a branch if the user asks for one.
- Merge into `main` only when the user tells you to. A fast-forward merge is permitted.

## Message format

- Use the Conventional Commits format: `<type>: <subject>`. Types: `feat`, `fix`, `chore`, `docs`, `refactor`, `test`, `style`, `perf`.
- Write the subject in lowercase and in the imperative. Use 72 characters maximum. Do not put a full stop at the end.
- In the body, tell why you made the change. Wrap lines at 72 characters.
- Before you commit, run `git diff .claude/settings.json`. Claude Code writes the permission approvals of a session to this file. Move each new `permissions` entry to `.claude/settings.local.json`. Git ignores that file. Then restore the key order of `.claude/settings.json` with `git checkout`, if no other change remains.
- Do not add a co-author line. The hook `.claude/hooks/block-coauthor.sh` blocks a commit with a Co-Authored-By trailer for Claude.
- Write the commit message with a heredoc:

```sh
git commit -F - <<'EOF'
fix: cut and collapse role and aria values from the page

A role or an aria-level value with a newline let a page forge extra
[ref_N] lines in the read_page output.
EOF
```
