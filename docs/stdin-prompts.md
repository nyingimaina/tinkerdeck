# Opt-in stdin prompts (OSC 697)

Tinkerdeck can show a non-blocking side-pane form when a program running in a terminal asks for
line-based input on stdin. A program opts in explicitly; Tinkerdeck never guesses an input type,
options, or that a program is waiting for input.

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
| `type`    | yes      | One of `"text"`, `"number"`, `"date"`, or `"select"`. Chooses the form control. |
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
- **Submit** validates the answer inline first, then writes the answer followed by exactly one
  Enter (`\r`, byte `0x0D` — the same byte xterm sends when the user presses Enter in the terminal
  and the line terminator ConPTY submits a line on; a bare LF does not submit) to that terminal's
  stdin through the same `writeInput` path typed keystrokes use.
  An empty text answer is allowed and sends a blank line. Invalid numbers, dates, or unchosen/
  unknown options show an inline error and are not sent. Answers containing CR or LF are rejected.
  A failed write shows an error and keeps the form open. A prompt is sent at most once.
- **Cancel** or dismissing the pane sends nothing.
- If the terminal stops, exits, or fails to start while a prompt is pending, its prompts are
  dropped without sending.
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

## Privacy and locality

Placement is stored only in the local workspace config. Prompt text, options and answers live
only in the window's memory while the queue or form is open: they are never written to the
workspace config, local or session storage, logs or error messages, and never sent over the
network. After the app closes, an unanswered prompt and any typed but unsubmitted value are
gone. A failed delivery reports only a generic error and never quotes the answer or backend
detail. Terminal names and status shown in the FAB and footer menus stay inside the app window.

## Ignored input and limits

- Unknown or missing identifiers, unsupported `type` values, missing or blank `prompt`, a `select`
  with no options or non-string options, invalid JSON, and payloads over 16 KiB are ignored: no
  form opens and terminal input/output is unchanged.
- A sequence split across multiple output chunks is recognized once it completes. Two valid
  sequences in a row produce two prompts in order. A truncated sequence that never terminates is
  not acted on.
- Ordinary text that merely looks similar to the escape sequence is displayed normally.
- Programs that do not print a valid OSC 697 declaration get no side-pane form. There is no
  heuristic guessing of input type, options, or waiting state.

## Scope: line-based prompts only

Only line-based stdin prompts are supported: the submitted answer is delivered as one line
(answer plus Enter), so the program should read stdin one line at a time (for example
`ReadLine`, `fgets`, `input()`, `readline`). Full-screen raw-mode programs that read individual
keystrokes (TUI editors, paged viewers, curses applications, and similar) are outside this feature
and are not expected to be answered by the form.
