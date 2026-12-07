---
name: writing-docs
description: Rules and project terms for the .md documents in this repository. Load it before you write or change a .md file.
---

# Writing documents

Write the project's `.md` files in ASD-STE100 Simplified Technical English (STE). `CLAUDE.md` gives the files and the text that this skill does not apply to.

## Use the ste100-writer skill

Also load the `ste100-writer` skill. Obey its procedure, its rules, and its checklist.

The rules below are specific to this project. They add to the ste100-writer skill. If a rule below and the ste100-writer skill have a conflict, obey the rule below. If a rule in `CLAUDE.md` and the ste100-writer skill have a conflict, obey `CLAUDE.md`.

These rules govern prose. They do not apply to code blocks, tables of identifiers, or quoted source text.

## Limits on the ste100-writer skill

- Keep descriptive sentences to 20 words maximum, not 25.
- Keep "require" and "about". Do not change them to "be necessary" and "approximately".
- Do not add articles to headings, bullets, or table cells.
- Keep technical names that end in "-ing", for example "scoring" and "caching".
- You do not have the official Dictionary. If a replacement from the "Do not use" tables needs a check, tell the user.

## Document content

- Put the answer or the main action in the first sentence of each section.
- Put a warning or a caution before the instruction that it applies to.
- Do not put version numbers or dates in document headers.
- Do not write change history in documents, for example "changed X to Y" or "after review". Git records the history.
- Exceptions: the date column and the supersession links in `docs/DECISIONS.md`. Version numbers and dates that are facts about the subject, for example a pinned dependency version or the end-of-life date of a dependency.

## Technical names

The project terms are below. Do not replace them with other words:

- bridge
- extension
- server
- service worker
- content script
- tool
- ref
- MCP group
- allowlist
- takeover

## Numbers and units

- Default units: time in ms or s, sizes in bytes, text lengths in characters, screen dimensions in px.
- Say which px when both can occur: CSS px or screenshot px (D-025).
