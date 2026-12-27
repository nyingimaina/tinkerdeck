# Stdin prompts (OSC 697)

Tinkerdeck can show a non-blocking side-pane form when a program running in a terminal asks for
line-based input on stdin. For ordinary scripts run through the app's own shell launch, transparent
hooks emit the OSC 697 request for the shell's input built-ins without editing the script and
without the script opting in. A program can also print an OSC 697 declaration itself.

## Automatic shell hooks

When the app launches a PowerShell, pwsh or Git Bash terminal with a non-empty command, it prepends
a small fixed-size hook prelude to the command string it already builds; the user's command text
and the script files are never changed. The hooks emit one valid single-line OSC 697 text request
on stdout before delegating to the real input facility:

- **PowerShell / pwsh**: global `Read-Host` and `Pause` wrappers. Prompt text comes from `-Prompt`
  (or a positional prompt) when supplied; otherwise the prompt is `Script is waiting for input`.
  `Pause` emits the generic label once even though it calls `Read-Host` internally. The generic
  label contains no choice list, so it never opens as a detected dropdown.
- **Git Bash**: an exported `read` function that emits only when stdin is a terminal (`[ -t 0 ]`),
  taking the prompt from `-p` (including combined options such as `-rp`) or the generic label. A
  `read` from a pipeline or a file, a `-t 0` availability check, and non-terminal reads stay silent.

Prompt text is stripped of control characters, blank text falls back to the generic label, and text
over 2000 characters is capped at 2000 so the scanner's 16 KiB / 2000-character limits stay valid.
Quotes, backslashes and other characters are JSON-escaped before the OSC sequence is written. A
prelude failure is swallowed so the original command still runs with its normal output and exit
code. After the real input facility returns, the hook emits `{"type":"clear"}` on stdout so the
pending form and "Requires user input" status close when the script resumes, including when the
answer was typed directly in the terminal instead of the side-pane form. A `clear` declaration
carries no prompt text and opens no form. Interactive empty-command Console launches keep their
existing completion hooks only.

Native programs that prompt on their own stdin (for example git credential prompts, `python`
`input()`, `npm`, `ssh`, `cmd /c pause`, or `[Console]::ReadLine()` in PowerShell) do not pass
through the shell's hooked input built-ins; they remain a known gap and raise no waiting state and
no notification.

## The declaration

Print one OSC 697 sequence on the program's output (stdout):

```
ESC ] 697 ; <JSON> BEL
```

or the string-terminator form:

```
ESC ] 697 ; <JSON> ESC \
```

Here `ESC` is byte `0x1B`, `BEL` is `0x07`, and `ESC \` is the two-byte ST terminator. The bytes
between `697;` and the terminator are one UTF-8 JSON object:

| Field     | Required | Meaning |
| --------- | -------- | ------- |
| `prompt`  | yes      | The question text shown in the form. Must be a non-blank string of at most 2000 characters. |
| `type`    | yes      | One of `"text"`, `"number"`, `"date"`, or `"select"`. Chooses the form control. The automatic hooks also emit `"clear"` with no `prompt` or `options` when an input wait ends. |
| `options` | select only | A non-empty array of strings for `"select"`: at most 100 options, each at most 200 characters. Non-string options are invalid. |

The payload may be at most 16 KiB (16384 bytes). JSON escaping applies: newlines or control
characters inside `prompt` or an option are written with JSON escapes, never as raw bytes.

`xterm` consumes OSC 697 like any other unknown OSC sequence, so the declaration never appears as
ordinary terminal text. Tinkerdeck scans the live merged terminal output once in the core, records
the terminal that asked (`terminalId` and `workspaceId`), and delivers a typed `stdin-prompt` event
to the main window only. The combined PTY stream is not split into stdout/stderr; stderr output is
ordinary terminal output.

## Examples

Text prompt:

```
ESC ] 697 ; {"prompt":"Your name?","type":"text"} BEL
```

Number prompt:

```
ESC ] 697 ; {"prompt":"How many workers?","type":"number"} BEL
```

Date prompt:

```
ESC ] 697 ; {"prompt":"Start date?","type":"date"} BEL
```

Select prompt:

```
ESC ] 697 ; {"prompt":"Deploy to which environment?","type":"select","options":["staging","production"]} BEL
```

PowerShell example that prints the text request and then reads one line:

```powershell
$osc = [char]27 + ']697;{"prompt":"Your name?","type":"text"}' + [char]7
[Console]::Out.Write($osc)
$answer = [Console]::ReadLine()
[Console]::Out.WriteLine("Hello, $answer")
```

## What the form does

- One non-blocking form is shown at a time, for the earliest pending prompt across terminals. The
  user can keep typing in the terminal and using other tabs while it is open.
- The form shows the prompt text and the terminal that asked. The control matches `type`: a text
  box for `text`, a number input for `number`, a date picker for `date`, and a dropdown of the
  declared options for `select`.
- For a prompt declared as `text`, the question text is checked once when the prompt arrives for
  a bracketed `[..]` or parenthesised `(..)` slash-separated choice list. Two-token yes/no lists
  whose tokens are `y`, `n`, `yes` or `no` in any capitalisation (for example `[Y/n]`, `(yes/no)`
  or `[yes/no]`) and numbered or lettered lists of 3 to 6 single-digit `1`-`9` or single-letter
  `a`-`z` tokens (for example `[1/2/3]` or `(a/b/c)`) open as an auto-detected dropdown of those
  printed tokens in printed order. Picking an option sends its token exactly as printed. Lists
  with more than 6 tokens or with spaces, paths, units, dates, fractions and ordinary prose stay
  plain text boxes with no switch; detection never runs for `number`, `date` or `select` prompts,
  and only the question text is inspected, never terminal output, terminal or workspace names, or
  declared options.
- Beneath any field whose choices were auto-detected sits a small per-field switch labelled
  `Detect choices from prompt`, exposed with the role and on/off state of a switch. Turning it off
  immediately replaces the dropdown with a plain text box for free-text entry and switches
  validation to plain text, while staying visible so it can be turned back on; turning it on
  immediately restores the dropdown with the same stored detected options in the same order.
  Turning it either way clears the current answer and any inline validation error and never
  submits or dismisses the prompt. Switching to a different prompt resets the field, error and
  switch to the state that applies to the new prompt's question text. Declared `select` prompts
  keep their own declared options and never show the switch, and `select`, `number` and `date`
  prompts never show it. The switch changes only the prompt it sits under.
- **Submit** validates the answer inline first, then writes the answer followed by exactly one
  Enter (`\r`, byte `0x0D` — the same byte xterm sends when the user presses Enter in the terminal
  and the line terminator ConPTY submits a line on; a bare LF does not submit) to that terminal's
  stdin through the same `writeInput` path typed keystrokes use.
  An empty text answer is allowed and sends a blank line. Invalid numbers, dates, or unchosen/
  unknown options show an inline error and are not sent. Answers containing CR or LF are rejected.
  A failed write shows an error and keeps the form open. A prompt is sent at most once.
- **Cancel** or dismissing the pane sends nothing.
- If the terminal stops, exits, or fails to start while a prompt is pending, its prompts are
  dropped without sending. When a hooked input wait ends and the script resumes (including when
  the answer was typed directly in the terminal), the matching `clear` declaration closes that
  terminal's pending prompt and clears its "Requires user input" status without sending input.
- Up to 10 pending prompts are queued per terminal in arrival order. A declaration beyond that
  cap is ignored without crashing, opening a form, adding an 11th entry or disturbing other
  terminals' prompts. After a submit or dismissal the next pending prompt appears; switching
  prompts resets the form.
- Prompt text up to the 2000-character declaration limit is shown in the form's wrapping,
  scrollable question region, and a `select` prompt of up to 100 options is a full-width
  scrolling dropdown; the Submit and Cancel controls stay visible and reachable below them.
- The FAB menu and footer background-terminal menu list and scroll through 100 or more
  background terminals; long terminal names are truncated visually while the full name stays
  available to assistive technology.
- While a prompt is queued for a running terminal, the FAB and footer status icons show
  "Requires user input". Opening either menu or updating a status icon does no polling and
  recomputes only entries whose state or pending mark changed.
- Each detected OSC 697 prompt event also raises one best-effort OS-level notification for that
  waiting terminal, even when the app was started with `--background` or is minimized. The
  notification contains only the cleaned, bounded terminal name and workspace name (trimmed,
  control characters dropped, whitespace collapsed, capped with an ellipsis) — never the prompt
  text, options, answers or terminal output. Clicking the notification — while it is on screen or
  later from the Windows Action Center — only brings the existing app window to the front
  (unhiding and unminimizing it) where the open side-pane prompt form is already waiting; it never
  submits or resends input. A missing, denied or failing notification does not delay the side-pane
  form or the waiting status, and failures are logged by terminal id only.

## Privacy and locality

Placement is stored only in the local workspace config. Prompt text, options and answers live
only in the window's memory while the queue or form is open: they are never written to the
workspace config, logs or error messages, and never sent over the network. The one exception is
the exact question text of prompts whose detection was turned off: that question text is kept in
local storage under `td.stdinPromptDetectionOff` until detection is turned back on, at most
500 texts with the oldest evicted first; turning detection back on removes the entry
immediately. Answers and all other prompt text stay in memory only and never reach logs or the
network. After the app closes, an unanswered prompt and any typed but unsubmitted value are gone.
A failed delivery reports only a generic error and never quotes the answer or backend detail.
Terminal names and status shown in the FAB and footer menus stay inside the app window.

## Ignored input and limits

- Unknown or missing identifiers, unsupported `type` values, missing or blank `prompt`, a `select`
  with no options or non-string options, invalid JSON, and payloads over 16 KiB are ignored: no
  form opens and terminal input/output is unchanged.
- A sequence split across multiple output chunks is recognized once it completes. Two valid
  sequences in a row produce two prompts in order. A truncated sequence that never terminates is
  not acted on.
- Ordinary text that merely looks similar to the escape sequence is displayed normally.
- Programs that do not print a valid OSC 697 declaration and do not use one of the hooked shell
  input built-ins get no side-pane form, no waiting state and no prompt notification: detection
  reads only the question text of hooked `text` prompts, and guessing from silence or output gaps
  stays ruled out; nothing is guessed from terminal output. Native programs that prompt on
  their own stdin are never detected; the only options derived from prompt wording are the strict
  bracketed or parenthesised choice lists printed in a hooked `text` prompt's question text, as
  described under "What the form does".

## Scope: line-based prompts only

Only line-based stdin prompts are supported: the submitted answer is delivered as one line
(answer plus Enter), so the program should read stdin one line at a time (for example
`ReadLine`, `fgets`, `input()`, `readline`). Full-screen raw-mode programs that read individual
keystrokes (TUI editors, paged viewers, curses applications, and similar) are outside this feature
and are not expected to be answered by the form.
