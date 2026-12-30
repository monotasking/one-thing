---
name: tool-creator
description: Create a new tool, or change one, for the user. Use when the user asks for a tool or a command, wants something they do again and again turned into one, or wants one of their onething tools changed.
---
A tool is a folder in `{{dir}}` holding a SKILL.md and a program. Saving the SKILL.md makes its name a command in bash, right away and in every later session. It runs only when called. For something that should happen by itself, make an extension instead (extension-creator).

## Files

```text
{{dir}}/parcel/
  SKILL.md
  scripts/parcel.py
```

```markdown
---
name: parcel
description: Look up where a parcel is. Use when the user asks about a delivery or gives a tracking number.
metadata:
  onething-command: scripts/parcel.py
  onething-secrets: PARCEL_API_KEY
---
Where a parcel is now: `parcel track SF1234`
Every stop so far: `parcel track SF1234 --all`

Prints one JSON object per stop: time, place, status.
```

- `name`: the same as the folder and the command. Lowercase letters, digits and hyphens, starting with a letter. It must not be the name of an existing command.
- `description`: what it does and when to use it. This line is all a later session sees before choosing the tool, so use the words the user would use.
- `metadata.onething-command`: the program, relative to the folder. It has to be under `metadata`, not at the top level.
- `metadata.onething-secrets`: names of the keys it needs, separated by spaces. Leave it out when there are none.
- Body: commands to copy, one per use, then what the output looks like. Keep it short.

## Program

- The first line says what runs it: `#!/usr/bin/env python3`, `#!/bin/sh`, `#!/usr/bin/env node`. No chmod needed.
- Use the standard library when it is enough. When a Python package is needed, use `#!/usr/bin/env -S uv run --script` and declare it in the script's `# /// script` block.
- One tool, one command. Put several operations behind subcommands: `parcel track`, `parcel list`.
- Take everything from arguments and standard input. Never prompt.
- `--help` prints the usage. On a mistake, print what is wrong to stderr and exit non-zero.
- Print only what is needed to answer. JSON when it has fields.
- It runs in the directory of the caller, so relative paths in arguments work. Find files of the tool itself from the path of the script.
- Keep data in the directory given by `$ONETHING_TOOL_DATA`, not in the tool's folder.

## Steps

1. Look at the real source first: call the API once, or open a sample file. Write the program for what it actually returns.
2. Write the program, then SKILL.md. The result of that call says whether the command is available, and what to fix when it is not.
3. Run `parcel --help` and one real example through the command, not through `python3 scripts/…`. Compare the output with the source.
4. Tell the user what it is called and one sentence they can say to use it.

## Keys

The program reads a key from the environment variable of that name and never prints it. Never ask for a key in the conversation and never write one into a file. When the tool needs one, write the tool first, then ask the user to fill it in under 设置 → 扩展 → Skill → the tool, and stop. Test after they say it is done.
