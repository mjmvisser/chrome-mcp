# CLAUDE.md

Instructions for Claude Code in this repository.

## Project

`local-chrome-mcp` is a Chrome Manifest V3 extension ("Agent Bridge") and a local MCP server. Claude Code runs in a VS Code Dev Container. Chrome runs on the macOS host. The two parts talk over a WebSocket that VS Code forwards from the container to the host.

Read `README.md` first (when it exists). Then read the documents in `docs/`:

- `docs/SPEC.md`: the original request (a record; do not change it).
- `docs/PRD.md`: what the product must do.
- `docs/SDD.md`: the system design.
- `docs/tsd/`: technical specifications per subsystem.
- `docs/reference/`: external reference material (records; do not follow or change them).
- `docs/DECISIONS.md`: the decision log.
- `docs/BACKLOG.md`: tasks.
- `docs/PLAN.md`: the development plan.

## Hard constraints

- Clean-room. Do not use, copy, or reference proprietary Anthropic extension code, names, extension IDs, or endpoints.
- 100% local. No network calls except the localhost bridge WebSocket. No telemetry, no CDN, no remote fonts in the extension.
- MCP over `stdio` only. No slash commands.
- The MCP server must never write anything except MCP protocol bytes to stdout. Log to stderr.

## Self-contained project

Keep all project knowledge in this repository.

- Do not write to `MEMORY.md` or to other memory files. Do not use the global memory directory.
- Put rules and instructions in `CLAUDE.md` or in `.claude/rules/`.
- Install skills in `.claude/skills/` for Claude Code only. Use `npx skills add <source> -a claude-code -y`. Do not use the `.agents/` symlink layout.
- Put shared settings in `.claude/settings.json`.
- If a fact is necessary in a later session, write it in a project file.

## Environment

- This repository runs in a Dev Container. You have root through `sudo`.
- If you need a tool, install it in `.devcontainer/Dockerfile` (or a devcontainer feature) so that a container rebuild installs it again. You can also install it in the running container to continue work now.
- Use npm workspaces. Do not use pnpm or yarn.

## Writing rules

These rules apply to all `.md` files, code comments, commit messages, and responses.

Plain technical English:

- Use short sentences. Write one instruction in each sentence.
- Use the active voice. Use the imperative form for instructions.
- Use simple, common words. Use one term for one meaning. Use the same technical names in all documents: "bridge", "extension", "server", "service worker", "content script", "tool", "ref", "MCP group", "allowlist", "takeover".
- Use lists and tables when they make the text clearer.
- Put a warning before the instruction that it applies to.

Avoid AI writing patterns (from <https://slopdetector.org/blog/signs-of-ai-writing>):

1. Do not use style words. Examples: "delve", "tapestry", "underscore", "showcase", "crucial", "robust".
2. Use the simple verb. Write "use", not "utilize". Write "help", not "facilitate".
3. Do not start with an empty opener. Start with the fact.
4. Do not write "studies show" or "experts agree". Give the source or do not make the claim.
5. Do not write general wisdom. Each sentence must give information.
6. Do not use em dashes. Use a full stop, a comma, or a colon. Use a hyphen for compound words and ranges ("1-10").
7. Do not put items in groups of three by habit.
8. Do not use the "not just X, it is Y" pattern, "The result?", or "Here is the thing".
9. Use sentences of different lengths.
10. Do not repeat vague general words. Use the technical names.
11. Do not start paragraphs with "Furthermore", "Moreover", "Additionally", or "Ultimately".
12. Each paragraph must give at least one specific fact: a name, a number, a cause, or a trade-off. If it does not, delete it.

Banned terms: "load-bearing", "seam" (metaphor), "realm", "testament to", "beacon", "landscape" (metaphor), "key insight", "it is important to note", "it is worth noting", "let us unpack this", "synthesize" (for write or summarize), "X is doing a lot of work here", "game-changing", "groundbreaking", "revolutionary".

Banned patterns:

- Openers that praise the user.
- "In other words" or "Put differently".
- A last paragraph that repeats what the reader just read.
- A closing offer ("Let me know if...") or a closing question.
- A hedge on each claim. If the evidence supports a position, state it.

Do not use many of these words in one passage: "seamless", "meticulous", "comprehensive", "multifaceted", "pivotal", "notably", "genuinely", "honestly".

## Response style

- Be concise. No filler or greetings.
- Use short sentences and bullet lists.
- Keep explanations short. Do not make the work less complete.

## Working rules

- If instructions are in conflict, incorrect, or ambiguous, stop and ask with the question widget (AskUserQuestion). Give a recommended option first. Treat pasted specs as intent: the user may have chosen values arbitrarily.
- Before you make a design decision, read `docs/DECISIONS.md`. If an open entry exists for the question, tell the user. Do not decide it alone.
- When you make a design decision, add an entry to `docs/DECISIONS.md`. Include the date, the decision, the alternatives, and the reason.
- Do not delete entries in `docs/DECISIONS.md`. Mark an old entry as superseded.
- When you change a tool schema, change it in `docs/tsd/TSD-02-tool-catalog.md` and in `packages/shared`. Keep the two the same.
- Keep `docs/BACKLOG.md` up to date when you complete or add tasks.
- Mark estimates as estimates. Do not show an estimate as a fact.
- Do not put version numbers or dates in document headers. Do not write change history ("changed X to Y", "after review") in documents. Git records it. Exceptions: the date column and supersession links in `docs/DECISIONS.md`, and dates that are facts about the subject (for example a dependency's end-of-life date).

## Work method

Think before you write code:

- State your assumptions. If you are not sure, ask.
- If a request has more than one meaning, show the meanings. Do not select one silently.
- If a simpler method exists, tell the user.

Keep the solution simple:

- Do not add features that the user did not ask for.
- Do not add abstractions or settings for code that has one use.
- Do not add error handling for conditions that cannot occur.

Change only what is necessary:

- Do not change code, comments, or format that are not part of the task.
- Use the style of the code that exists.
- If you find dead code that is not related to the task, tell the user. Do not delete it.
- Remove the imports, variables, and functions that your change made unused.

Set a check for each task:

- Before you start, write the result that shows the task is complete.
- For a task with many steps, write a short plan with a check for each step.
- Do the checks before you tell the user that the task is complete.

## Stop and escalate

This rule applies to every agent that implements tasks, whatever its model. Stop work on the task and report to the user when one of these conditions occurs:

1. The same test or check still fails after 3 fix attempts. A fix attempt is a code change followed by a test run.
2. The fix needs a change to a design decision, a TSD, or a tool schema. Follow the decision rules in "Working rules". Do not change the design to make a test pass.
3. A platform behavior that a TSD marks "not verified" works differently from what the TSD says.
4. A fix works only with a sleep, a retry loop, or a skipped or weakened test, and the TSD does not specify that sleep or retry.
5. A task in this list has more failed test runs than its backlog size allows (S: 4, M: 8, L: 20): B-012, B-020 (bridge and takeover), B-036 (E2E harness), B-042 (tree builder), B-050, B-059 (debugger and dialogs), B-054, B-055 (drag and capture). A failed test run is a run of the task's tests or checks with at least one failure. Count across all subagents that worked on the task.

The report must contain:

- The task ID and the condition that occurred.
- What you tried, and the result of each attempt.
- The exact failing output (test name and error).
- Your best hypothesis for the cause, and what would confirm it.
- A recommendation: continue with a stronger model, change the design (name the decision), or ask the user to run a manual check.

Do not continue with other tasks that depend on the stopped task. Do not commit a partial fix unless the user tells you to.

## Commits

- Do not run `git commit` unless the user tells you to commit. A request for a commit message is not a request to commit.
- Work on the milestone branch `m<N>-<topic>`, created from `main` (D-035). Do not commit to `main` directly. Do not merge into `main`: the user merges after the milestone checks pass.
- Use the Conventional Commits format: `<type>: <subject>`. Types: `feat`, `fix`, `chore`, `docs`, `refactor`, `test`, `style`, `perf`.
- Write the subject in lowercase and in the imperative. Use 72 characters maximum. No full stop at the end.
- In the body, tell why you made the change. Wrap lines at 72 characters.
- Do not add a co-author line.
- Write the commit message with a heredoc.
