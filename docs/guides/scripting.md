# Driving Ghostlight from a script

Ghostlight does not need an MCP client to do browser work. Eleven first-class CLI verbs (`nav`,
`snap`, `read`, `find`, `click`, `fill`, `type`, `key`, `wait`, `tabs`, `shot`) and the full-catalog
`ghostlight call` command invoke the same tools, through the same governance, and write the same
audit record. They exist for scripts, CI checks, and agent skills that drive a visible browser
session under your command.

## First-class CLI verbs and named scopes

For interactive shell loops, UI verification, and scripts, the shorthand verbs map directly onto
Ghostlight's catalog tools without hand-quoting JSON envelopes:

```sh
ghostlight --session pr-42 nav https://localhost:3000/login
ghostlight --session pr-42 snap
ghostlight --session pr-42 fill target_a1b2=ada@example.com --submit "Sign in"
ghostlight --session pr-42 wait "Dashboard"
ghostlight --session pr-42 shot ./dashboard.jpg
ghostlight --session pr-42 tabs close-all
```

| Verb | Maps to | Common form |
| --- | --- | --- |
| `nav <url>` | `browser_navigate` | `ghostlight nav https://example.com` (`--new-tab`, `--no-digest`) |
| `snap` | `browser_inspect` | `ghostlight snap` (`--scope controls\|structure\|all\|document`, `--root <target>`) |
| `read [target]` | `browser_read` | `ghostlight read` (`--article`, `--offset <n>`, `--max-chars <n>`) |
| `find <text>` | `browser_find` | `ghostlight find "Submit"` (`--scope control`, `--exact`) |
| `click <target\|name>` | `browser_click` | `ghostlight click target_a1b2` or `ghostlight click "Save" --role button` |
| `fill <target=val>...` | `browser_fill_form` | `ghostlight fill target_a1b2=Ada "Role"=Admin --submit "Save"` |
| `type <target\|name> <text>` | `browser_type_text` | `ghostlight type "Search" "query" --clear` (or `--focused <text>`) |
| `key <key>` | `browser_press_key` | `ghostlight key Enter` or `ghostlight key ctrl+k` |
| `wait [value]` | `browser_wait` | `ghostlight wait`, `ghostlight wait 1500ms`, or `ghostlight wait "Saved"` |
| `tabs [action]` | `browser_tabs` | `ghostlight tabs`, `tabs focus <tab>`, `tabs close <tab>`, `tabs close-all`, `tabs wait` |
| `shot [path]` | `browser_screenshot` | `ghostlight shot ./page.jpg` (`--full-page`, `--target <target>`) |

Every verb and `ghostlight call` accept `--session <name>` (1 to 64 ASCII characters in
`[A-Za-z0-9._-]`) either before or after the subcommand:

- Tabs open in their own `<ghost> Command line (<name>)` group, isolated from your interactive
  terminal and from other concurrent scripts.
- `--session <name>` takes precedence over `GHOSTLIGHT_SESSION`.
- Every terminal record in `audit.jsonl` carries `"session_scope": "<name>"` inside `provenance` so
  audit trails group cleanly by workflow.
- `ghostlight tabs wait` (or `ghostlight tabs --wait-shared`) parks with zero polling until you
  click **Hand this tab to Ghostlight** in the browser extension popup, then prints the shared
  `tab_` handle and arrival digest.

## Raw tool calls with `ghostlight call`

```sh
ghostlight call browser_tabs '{"action":"list"}'
ghostlight call browser_navigate '{"url":"https://example.com"}'
```

The command prints Ghostlight's sentence for what happened, and exits with the terminal status:

| Exit | Meaning |
| --- | --- |
| 0 | Succeeded |
| 1 | The call could not be made: bad arguments, bad JSON, or no reachable service |
| 2 | Blocked by authority |
| 4 | Failed |
| 5 | Cancelled |
| 6 | The effect cannot be determined |

**Six is not a failure and not a success.** An uncertain effect may or may not have happened, so a
script must not retry it blindly. That is why it has its own code rather than sharing with 4.

`--json` prints the whole terminal result instead of the sentence, for a script that wants the
facts:

```sh
ghostlight call browser_read '{"tab":"tab_a1b2"}' --json | jq -r .facts.text
```

`--json` prints the result as the model sees it: a field at its default is left out
(`history_storage` `saved`, `readiness` `not_applicable`, `next_steps` empty). Read an absent field
as its default. An absent `facts.coverage` means nothing limited the result; when a policy exclusion,
an unavailable document or a size ceiling did, the full block is present, and a `browser_flow` row
carries it even when the step's result was cut for size. An item's `state` (empty) and
`credential_class` (false) are left out at their default, as are a document-tree node's `label`
(empty) and `children` (empty); an item's `value` of `""` stays, since an empty field is a fact:

```sh
ghostlight call browser_navigate '{"url":"https://example.com"}' --json \
  | jq -r '.history_storage // "saved"'
```

`--output <file>` writes bounded content, which today means a screenshot's image bytes. Without it
a capture reports that its content was omitted, since a megabyte of base64 in a terminal helps
nobody. In a batch, later captures gain an index rather than overwriting the first.

`--catalog` lists the tools this build offers. Their full contract is in
[`../1.0/LANGUAGE.md`](../1.0/LANGUAGE.md). `ghostlight call --help` (or `-h`) prints the usage, the
exit codes and the session variable on one screen, and reaches no service.

## Session continuity across commands

By default, every command you run in one interactive terminal shares a session, so consecutive calls
reach the same controlled tabs:

```sh
ghostlight nav https://example.com          # opens tab_a1b2
ghostlight read tab_a1b2
ghostlight tabs close tab_a1b2
```

When you invoke Ghostlight from an automated script, subshell, `npx` wrapper, or parallel worker,
pass `--session <name>` (or set `GHOSTLIGHT_SESSION` once in the environment) instead of relying on
parent-process detection:

```sh
export GHOSTLIGHT_SESSION="deploy-check-$$"
```

`--session <name>` wins when both are set, keeps tabs in their own `<ghost> Command line (<name>)`
group, and writes `"session_scope": "<name>"` into `audit.jsonl`. Session names identify a
workspace for tab grouping and audit; they grant no extra permissions.

When a CLI session ends, Ghostlight releases its tabs. Because the extension's **Preserve
controlled tabs** toggle is on by default, released tabs leave the group and stay open as visible
evidence unless you turn that toggle off or run `ghostlight tabs close-all` under a policy and
extension setting that permit closing.

For a multi-step batch over stdin, `ghostlight call --stdin` reads one `<tool> <json>` line at a
time so a caller can inspect each JSON result before sending the next line:

```sh
printf '%s\n' \
  'browser_navigate {"url":"https://example.com"}' \
  'browser_tabs {"action":"list"}' \
  | ghostlight call --stdin --json
```

When all steps are known ahead of time, `browser_flow` runs 1 to 20 tool calls in a single
invocation (stopping on the first error by default) and resolves inter-step values with `flow_ref`
(including `"$prev"`).

Two habits keep scripts resilient:

- **Prefer semantic selectors over stashed target handles.** Click, `type_text`, `fill_form`,
  `upload`, and `selector_present` waits accept `{ "name": "...", "role": "button", "exact": true }`
  or shorthand label syntax on the CLI, which survives full-page navigations.
- **Keep tab handles across recreations.** Navigating a `tab_` handle whose tab was closed reopens
  a fresh controlled tab under that same handle and notes it in the summary.

## Governance on the CLI

CLI verbs and `ghostlight call` cross the exact same executor, capability rules, Step-Up approval
broker, credential checks, and tab-close interlock as MCP agent calls. Every audit line records
`"channel": "cli"` (plus `"session_scope"` when `--session <name>` was used):

```json
{ "tool": "browser_navigate", "channel": "cli", "capabilities": ["read"], "allowed": true }
```

Channel attribution is for visibility and policy guardrails (`channels.cli.enabled`), not a sandbox
against untrusted code already running as your OS user.

## Worked examples

[`scripts/browser-journey.ps1`](../../scripts/browser-journey.ps1) and
[`scripts/browser-journey.sh`](../../scripts/browser-journey.sh) are the same complete journey for
PowerShell and POSIX shell: open a page, list tabs, read it, capture it to a file, and close the
tab. Every step is a plain `ghostlight call` in its own process, and they share a session because
they share a shell, which is how the last step closes exactly the tab the first one opened. The
shell scripts require `jq` for typo-safe JSON construction and result decoding.

It exits with Ghostlight's own code rather than inventing one, so a refusal stays distinguishable
from a breakage. On a default install the close step is refused by the browser's preserve-tabs
setting and the script exits 2, which is governance working rather than the journey failing.

The optional `demo-brief` scripts are a longer form journey with adjustable pacing:

```powershell
./scripts/demo-brief.ps1 -Beat 0.4 -CompletionHold 5
```

```sh
./scripts/demo-brief.sh --beat 0.4 --completion-hold 5
```

The optional Card Foundry scripts exercise the same public CLI:

```sh
./scripts/demo-foundry.sh --beat 0.6
```

Ten steps, three capability classes, one session, and no typed value anywhere in the audit.

```
STEP         STATUS     WHAT HAPPENED
----         ------     -------------
open         succeeded  Opened example.com.
list         succeeded  Listed 1 controlled tab.
read         succeeded  Read 9 words from example.com.
screenshot   succeeded  Captured the viewport at 1280x720.
close        succeeded  Closed the controlled tab.
```

## If nothing is running

`ghostlight call` starts the local service the same way a client does, so a script does not need to
launch anything first. A fresh deployment lock suppresses that, so a call during an upgrade fails
cleanly rather than racing the installer.

## Writing an integration rather than a script

If you are building a program rather than a shell script, it can speak the local service bridge
directly instead of shelling out: the per-user relay endpoint, an `mcp` opening on the `cli`
channel, then MCP lines, as specified in [relay protocol 4](../design/relay-protocol-4.md) (extended
compatibly through relay protocol 6 in `crates/relay`). That is
the same contract `ghostlight call` uses, and it is the caller an organization can hold to a signature (see
[ADR-0105](../adr/0105-scripted-intake-channels.md)).
