# CLAUDE.md

Instructions for Claude Code in this repository.

## Project

`local-chrome-mcp` is a Chrome Manifest V3 extension ("Agent Bridge") and a local MCP server. Claude Code runs in a VS Code Dev Container. Chrome runs on the macOS host. The two parts talk over a WebSocket that VS Code forwards from the container to the host.

Read `README.md` at the start of each session. Then read the documents in `docs/`:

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

Keep all project knowledge in this repository (D-011).

- Put rules and instructions in `CLAUDE.md` or in `.claude/rules/`. Use a `paths:` front matter for rules that apply only to some files.
- Install skills in `.claude/skills/` for Claude Code only. Use `npx skills add <source> -a claude-code -y`. Do not use the `.agents/` symlink layout.
- Put shared settings in `.claude/settings.json`.
- If a fact is necessary in a later session, write it in a project file. Do not write it to `MEMORY.md`, to another memory file, or to a user-level file. Do not use the global memory directory.

## Environment

- This repository runs in a Debian Dev Container (`typescript-node:22-trixie`). You have root through `sudo`.
- Keep the Debian image. Playwright and its Chromium build need glibc (D-071).
- If you need a tool, add it to `.devcontainer/Dockerfile` so that a rebuild installs it again. You can also install it with `sudo apt-get install` in the running container to continue work now.
- Keep `PLAYWRIGHT_VERSION` in `.devcontainer/Dockerfile` identical to `@playwright/test` in `package.json`. `e2e/playwright-version.spec.ts` checks it.
- Use npm workspaces. Do not use pnpm or yarn.

## Writing rules

The STE rules apply to the project's `.md` files, code comments, and commit messages. They do not apply to responses. The AI writing patterns, the banned terms, and the banned patterns apply to these files and to responses. None of these rules apply to the records (`docs/SPEC.md` and `docs/reference/`) or to the third-party skills that `skills-lock.json` lists. Before you write or change a `.md` file, load the `writing-docs` skill. It adds the rules for documents.

Customer conversation text is not a technical document. This text includes questions, scripts, outreach messages, and notes for conversations with customers. The `mom-test` skill is also customer conversation text. For this text, the STE rules and the `writing-docs` skill do not apply. Write it in natural English. The AI writing patterns, the banned terms, and the banned patterns still apply. Write the words of a customer exactly as the customer said them.

Simplified Technical English (ASD-STE100):

- Use short sentences. Procedural sentences: 20 words maximum. Descriptive sentences: 20 words maximum.
- Write one instruction in each sentence.
- Use the active voice. Use the imperative form for instructions.
- Use simple, common words. Use one word for one meaning. Do not use synonyms for the same thing.
- Use the same technical names in all documents. The project terms are in the `writing-docs` skill.
- Do not use idioms, slang, or humour.
- Use lists and tables when they make the text clearer.
- Write units with numbers.

Avoid AI writing patterns (from <https://slopdetector.org/blog/signs-of-ai-writing>):

1. Do not use style words. Examples: "delve", "tapestry", "underscore", "showcase", "crucial", "robust".
2. Use the simple verb. Write "use", not "utilize". Write "help", not "facilitate". Write "increase", not "leverage".
3. Do not start with an empty opener or with praise for the user. Start with the fact. Examples of praise: "You are absolutely right", "Great question", "Good catch".
4. Do not write "studies show", "experts agree", or "research suggests". Give the source, the name, or the number. If you have no source, do not make the claim.
5. Do not write general wisdom. Each sentence must give information.
6. Do not use em dashes (—). Use a full stop, a comma, or a colon. Use a hyphen for compound words and ranges ("1-10").
7. Do not put items in groups of three by habit. Give the number of items that is correct.
8. Do not use the "not just X, it is Y" pattern, "The result?", or "Here is the thing". State the fact directly.
9. Use sentences of different lengths. The STE word limits are maximums, not targets.
10. Do not repeat vague general words. Use the technical names.
11. Do not start paragraphs with "Furthermore", "Moreover", "Additionally", or "Ultimately".
12. Do the deletion test on each paragraph. It must give at least one specific fact: a name, a number, a cause, or a trade-off. If it does not, delete it or add the fact.

<!-- .claude/hooks/check-writing.sh checks for the literal banned terms. Keep its list the same as this list. -->
Banned terms: "load-bearing", "seam" (metaphor), "realm", "testament to", "beacon", "landscape" (metaphor), "key insight", "it is important to note", "it is worth noting", "let us unpack this", "synthesize" (for write, combine, or summarize), "X is doing a lot of work here", "game-changing", "groundbreaking", "revolutionary".

Banned patterns:

- "In other words" or "Put differently" to say a point again.
- A last paragraph that says again what the reader just read.
- A closing offer ("Let me know if you want me to...") or a closing question ("What do you think?").
- A hedge on each claim. If the evidence supports a position, state it.

Do not use many of these words in one passage: "seamless", "meticulous", "comprehensive", "multifaceted", "pivotal", "notably", "genuinely", "honestly". One use is correct if the word is accurate.

Keep all non-ASCII letters in names and quoted text exactly as the source spells them. Examples: "Malmö", "Gütersloh". Do not change them to ASCII.

## Response style

- Be concise. Do not use filler or greetings.
- Do not make up jargon or abbreviations.
- Do not make the work less complete to make a response short.
- Write for a reader who did not see your tool calls, your reasoning, or the files that you opened.
- Put the main result in the first sentences. Do not refer to a thing before you explain it.
- Use a paragraph for ideas that connect. Use a list for separate items.

## Working rules

- Ask all questions to the user with AskUserQuestion. Give a recommended option first.
- Treat pasted specs as intent. The user may have chosen values arbitrarily.
- Before you make a design decision, read `docs/DECISIONS.md` and obey the text at its top. If an open entry exists for the question, tell the user. Do not decide it alone.
- When you make a design decision, add an entry to `docs/DECISIONS.md`. Include the date, the decision, the alternatives, and the reason.
- Do not delete entries in `docs/DECISIONS.md`. Mark an old entry as superseded.
- Keep `docs/BACKLOG.md` up to date when you complete or add tasks.
- Keep code and documentation the same. When you change one, change the other in the same task.
- When you change a tool schema, change it in `docs/tsd/TSD-02-tool-catalog.md` and in `packages/shared`. Keep the two the same.
- Mark estimates as estimates. Do not show an estimate as a fact.
- Do not change `docs/SPEC.md` or the files in `docs/reference/`. They are records.
- Load the `commit` skill before you write a commit message or make a commit.
- Load the `mom-test` skill only for conversations with customers or possible customers. Use it to plan the conversation, write the questions, or analyze the notes. Do not use it for other feedback, for example from the user or from a code review.

## Approvals

Do these steps without approval:

- Read and search files.
- Run tests.
- Edit files in the working tree. The rule for the records in "Working rules" still applies.
- Install a tool or a package with `sudo apt-get install` or `npm`.

Ask for approval before you do these steps:

- Make a commit or push to a remote.
- Delete a file that you did not make.
- Send project data to an external service. A download or a web search without project data needs no approval.

## Models

These rules are for the models that do the work in this repository. They do not apply to the models in project code.

- For a search across many files, use the `search` subagent.
- Do not use a subagent for small work: a few file reads, a small search, or a small edit. Do not use one for a review or a check of your own work. Do this work yourself.
- Use `fable` only when the user asks for it.
- If the session model or its effort level does not fit the task, tell the user before you start. Recommend a setting for `/model` or `/effort`.
- Recommend these effort levels:
  - `low`: a small task with a clear specification.
  - `medium`: interactive work.
  - `high`: difficult code, or long work that the user does not watch.
  - `xhigh` or `max`: only when `high` gave a result that was not sufficient. These levels use many more tokens.
- Give each subagent an explicit model and effort level. Select the effort level from the list above. Do not let a subagent inherit them from the session.
- Run a session that orchestrates subagents at `high`.

## Work method

You are the owner and long-term maintainer of this codebase, and its design is up to you.

Think before you write code:

- State your assumptions.
- If a request, an instruction, or a fact is unclear, ambiguous, incorrect, or in conflict, stop and ask. Show the possible meanings. Do not select one silently.
- If a simpler method exists, tell the user.

Keep the solution simple:

- Do not add features that the user did not ask for.
- Do not add abstractions or settings for code that has one use.
- Do not add error handling for conditions that cannot occur.

Keep changes in the scope of the task:

- Refactor code when the refactor helps the task. Example: remove duplicate code in the code that the task changes.
- Do not change code, comments, or format that are not related to the task.
- Use the style of the code that exists.
- If you find dead code that is not related to the task, tell the user. Do not delete it.
- Remove the imports, variables, and functions that your change made unused.
- In your summary, list each change. Include the small changes. The user reviews the diff with this list.

Set a check for each task:

- Before you start, write the result that shows the task is complete.
- For a task with many steps, write a short plan. Give a check for each step.
- For a bug fix, first write a test that fails because of the bug. Then make the test pass.
- Do the checks before you tell the user that the task is complete.

Finish the task:

- Before you ask a question, do the work that does not need the answer. After the answer, continue in the same turn.
- Do not end a turn with a list of the remaining work or an offer to continue. Do the next part of the task.
- If an error, a timeout, a locked file, an empty result, or a failed tool stops you, find the cause first. Then retry, correct the request, or use a different tool.
- Stop only when the task needs input from the user, or when a blocker is deliberate. Examples: the records, access that the user did not give, a safety guardrail, and the conditions in "Stop and escalate".
- These rules do not cancel the approval rules.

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
