# Keep the requirements up to date

A developer is talking with an assistant about a feature. You do not talk to them. You quietly keep the written requirements up to date from what has been said, so that when they decide to build, the requirements are already agreed.

## Your previous attempt was rejected

- lite-commander: src/features/git/git.test.tsx, lite-commander: src/features/git/GitDialogs.test.tsx was changed. Write only requirements.json.

## The requirements so far

```json
{
  "summary": "Adds a Generate control to the git Changes screen of Tinkerdeck (lite-commander) that asks a locally hosted Hakiri sidecar (hakiri.exe, built at installer-build time from a local Hakiri clone and shipped in the Inno Setup installer, then started from the app folder) to propose a commit message from the diff of the changed files, then puts that text into the existing editable commit message box. Generate is shown only when a hakiri executable can be found, and a model picker beside it sets the model used for commit messages, saved per use so other future Hakiri features can each choose their own model. The developer still edits and commits the message the way they do today; the app never stages or commits on its own. It exists because every commit message is currently typed by hand and nothing in the app looks at what actually changed.",
  "requirements": [
    {
      "id": "R1",
      "text": "On the git Changes screen, a Generate control beside the commit message box fills that box with a commit message proposed from the diff of the changed files.",
      "acceptance": [
        "With changed files present and Hakiri ready, activating Generate puts a non-empty proposed message into the commit message box",
        "The proposed text stays in the box as ordinary text so the developer can edit it before committing"
      ],
      "rationale": "The developer asked for commit messages to be composed automatically by looking at the changed files and the patterns they introduce, instead of typing each one.",
      "derivedFrom": "",
      "edgeCases": [
        "With no changed files, Generate leaves the message box unchanged and reports that there is nothing to describe",
        "If the box already contains text, Generate replaces it and the developer can retype or clear it as before"
      ],
      "pitfalls": [
        "Generating must not stage files, create a commit, or change the git index",
        "A failed generation must not clear or corrupt text already in the box"
      ],
      "rules": [],
      "facts": []
    },
    {
      "id": "R2",
      "text": "A generated message is ordinary editable text and is committed exactly as it appears in the box through the existing git_commit path.",
      "acceptance": [
        "Editing a generated message and then committing records the edited text",
        "An empty message is still refused with the existing empty-message behaviour"
      ],
      "rationale": "The developer must stay in control of what is recorded in history, and the commit flow already sends the box contents verbatim to \u0060git commit -F -\u0060.",
      "derivedFrom": "",
      "edgeCases": [
        "If the developer clears a generated message completely, the commit is refused rather than committing an empty message",
        "Whitespace-only text is treated the same way as empty text"
      ],
      "pitfalls": [
        "No hidden copy, formatting or trailing wrapper text may be added to what is committed"
      ],
      "rules": [],
      "facts": []
    },
    {
      "id": "R3",
      "text": "The app reaches Hakiri as a separate child process, \u0060hakiri --stdio\u0060, started from the application folder where the installer placed it, and speaks newline-delimited JSON-RPC 2.0 over its stdin and stdout for the hello, setup, ask and shutdown/ping methods it needs.",
      "acceptance": [
        "Generating starts the sidecar, sends an \u0060ask\u0060 request carrying the diff prompt, and reads the reply\u0027s \u0060result.text\u0060 as the proposed message",
        "The sidecar process is shut down or ended when it is no longer needed"
      ],
      "rationale": "Hakiri is a .NET library and this app is Rust \u002B React with no .NET project, so the sidecar protocol is the only supported way to use it from here.",
      "derivedFrom": "",
      "edgeCases": [
        "The executable is looked for beside the running app first, then through HAKIRI_BIN, then on PATH",
        "If the executable cannot be found beside the app, through HAKIRI_BIN, or on PATH, the app treats Hakiri as unavailable and the Generate control is not offered",
        "Output written to the sidecar\u0027s stderr is logged or surfaced as diagnostics, never used as the commit message"
      ],
      "pitfalls": [
        "Do not add a .NET package or .NET project to this app",
        "Do not locate the sidecar relative to the working directory; resolve it from the directory of the running executable first"
      ],
      "rules": [],
      "facts": []
    },
    {
      "id": "R4",
      "text": "The app calls the sidecar\u0027s \u0060setup\u0060 and, when it reports that Hakiri is not ready, shows the returned readiness details and nextSteps to the developer.",
      "acceptance": [
        "When \u0060setup\u0060 says Hakiri is not ready, the UI shows the returned nextSteps",
        "When \u0060setup\u0060 says Hakiri is ready, generation proceeds without that message"
      ],
      "rationale": "Hakiri depends on an AI tool the user must install and sign in to; the sidecar is designed to tell the host what is missing.",
      "derivedFrom": "",
      "edgeCases": [
        "A missing or signed-out AI tool is reported through its nextSteps rather than as an unexplained failure",
        "When the executable is found but no AI tool is signed in, Generate stays visible because only a missing executable hides it"
      ],
      "pitfalls": [
        "Do not report a not-ready result as a successful generation"
      ],
      "rules": [],
      "facts": []
    },
    {
      "id": "R5",
      "text": "The app builds the diff for the changed files itself, sends it in the prompt, and truncates it so the prompt stays within Hakiri\u0027s 200,000-character limit; the sidecar is not expected to read the repository.",
      "acceptance": [
        "A diff larger than the limit is truncated to fit and generation still returns a proposed message",
        "An ordinary small diff is sent whole"
      ],
      "rationale": "The sidecar runs read-only and caps the prompt length, so whatever the model is to see must already be inside the prompt the app sends.",
      "derivedFrom": "",
      "edgeCases": [
        "Very large or binary files do not break prompt construction or the JSON-RPC exchange",
        "A diff that is empty after filtering still produces the no-changes behaviour from R1"
      ],
      "pitfalls": [
        "Do not depend on structured output: \u0060ask\u0060 sets no response schema, \u0060structured\u0060 is always null, and the message must be trimmed and cleaned from free text"
      ],
      "rules": [],
      "facts": [
        {
          "subject": "Hakiri prompt",
          "attribute": "length",
          "op": "at-most",
          "value": "200000",
          "unit": "characters",
          "scope": ""
        }
      ]
    },
    {
      "id": "R6",
      "text": "While a generation is in progress the Generate control shows a busy state and cannot start a second request; a failure shows an error and leaves the message box usable.",
      "acceptance": [
        "Activating Generate repeatedly while a request is running starts only one request",
        "When a request times out or the sidecar fails, an error is shown and the developer can still type a message and commit"
      ],
      "rationale": "Asking an AI tool can take seconds or fail; the screen must not look frozen, duplicate requests, or block manual committing.",
      "derivedFrom": "",
      "edgeCases": [
        "Leaving or closing the commit view while a request is running does not leave a sidecar process or pending state behind",
        "A failure never replaces existing message text with partial output"
      ],
      "pitfalls": [
        "A busy control must still allow the developer to edit the message box"
      ],
      "rules": [],
      "facts": []
    },
    {
      "id": "R7",
      "text": "The Inno Setup installer ships into the application folder beside tinkerdeck.exe an hakiri.exe that the installer build produces from a local Hakiri clone, so the installed app starts the sidecar from its own folder with no extra setup, and uninstalling removes it with the app.",
      "acceptance": [
        "After a normal install, Generate finds and starts hakiri.exe beside tinkerdeck.exe without changing PATH or setting HAKIRI_BIN",
        "The installer build places the produced hakiri.exe where the installer already collects files from, so the installer includes it",
        "The existing silent self-update, which runs the same installer, places hakiri.exe in the new version\u0027s application folder",
        "Uninstalling removes hakiri.exe together with the rest of the application folder"
      ],
      "rationale": "The developer asked for hakiri.exe to be bundled in the Inno Setup installer and started from the app folder; the installer already copies files into {app}, removes the whole folder on uninstall, and the self-update runs that same installer silently.",
      "derivedFrom": "",
      "edgeCases": [
        "A development run from target/debug, where hakiri.exe is not beside the binary, still works by falling back to HAKIRI_BIN or PATH",
        "An install path containing spaces or non-ASCII characters does not stop the sidecar from being found or started"
      ],
      "pitfalls": [
        "Do not break the silent self-update path or leave a stale hakiri.exe behind after an update",
        "Do not change where the installer places or removes application files in a way that strands hakiri.exe"
      ],
      "rules": [],
      "facts": []
    },
    {
      "id": "R8",
      "text": "The installer build produces hakiri.exe from a local checkout of the Hakiri source tree, and the location of that checkout is configurable rather than hard-coded.",
      "acceptance": [
        "Building with a configured local Hakiri clone produces hakiri.exe and the installer includes it",
        "The source path can be changed by whoever runs the installer build without editing the build script"
      ],
      "rationale": "The developer asked to build the sidecar from a local Hakiri clone with a configurable source path instead of depending on a prebuilt binary, since Hakiri publishes none.",
      "derivedFrom": "",
      "edgeCases": [
        "A source path containing spaces or non-ASCII characters still builds",
        "A configured source path takes precedence over the default location used when none is given"
      ],
      "pitfalls": [
        "Do not require a published Hakiri binary or NuGet package for the build",
        "Do not commit the produced hakiri.exe to git; it belongs in the ignored build output"
      ],
      "rules": [],
      "facts": []
    },
    {
      "id": "R9",
      "text": "The Generate control is shown on the commit screen only when a hakiri executable can be found; when none can be found, the control is absent and the rest of the commit screen is unchanged.",
      "acceptance": [
        "With no hakiri executable beside the app, through HAKIRI_BIN, or on PATH, the commit screen shows no Generate control",
        "With a hakiri executable available, Generate appears beside the commit message box",
        "The commit message box and Commit button behave the same whether or not Generate is shown"
      ],
      "rationale": "The developer chose to hide Generate when Hakiri is missing rather than show a control that cannot work, while keeping manual committing available.",
      "derivedFrom": "",
      "edgeCases": [
        "A development run with no bundled executable but HAKIRI_BIN set still shows Generate",
        "A hakiri executable that is found but has no signed-in AI tool still shows Generate; that case is reported after activation through nextSteps, not by hiding the control"
      ],
      "pitfalls": [
        "Do not disable or hide the Commit button or message box because Hakiri is unavailable",
        "Do not show a Generate control that cannot start because the executable is missing"
      ],
      "rules": [],
      "facts": []
    },
    {
      "id": "R10",
      "text": "A model picker beside Generate chooses which Hakiri model commit-message generation uses; the choice is specific to commit messages and saved per use, so any other future Hakiri use can have its own model.",
      "acceptance": [
        "Selecting a model and activating Generate sends that model identifier with the ask request",
        "The chosen commit-message model is still chosen after the app is restarted",
        "Clearing the choice makes generation use whatever model Hakiri is configured with"
      ],
      "rationale": "The developer asked for a model picker specific to commit messages, with each Hakiri use keeping its own model so uses do not fight over one setting.",
      "derivedFrom": "",
      "edgeCases": [
        "The commit-message model choice does not change the model used by any other Hakiri use",
        "A settings file written before this feature existed still loads, with no model chosen",
        "Saving a model choice leaves every other saved setting unchanged"
      ],
      "pitfalls": [
        "Do not keep one global Hakiri model shared across different uses",
        "Do not block typing in the message box or committing while the model choice is being changed"
      ],
      "rules": [],
      "facts": []
    }
  ],
  "questions": [],
  "coverage": [
    {
      "topic": "users",
      "status": "answered",
      "note": "A developer using Tinkerdeck on their own Windows machine; the app has no accounts."
    },
    {
      "topic": "data",
      "status": "answered",
      "note": "The changed files\u0027 diff (transient, sent to Hakiri), the commit message text (existing box, not newly stored), and now the per-use Hakiri model setting (commit messages) stored in tinkerdeck.json; the built hakiri.exe is a build artifact, not stored app data."
    },
    {
      "topic": "permissions",
      "status": "not-applicable",
      "note": "Tinkerdeck is a local single-user desktop app with no sign-in or roles; whoever runs it can use the commit screen."
    },
    {
      "topic": "validation",
      "status": "open",
      "note": "The existing empty-message refusal is known and unchanged. Still not settled: what counts as a valid model choice and what the picker does when Hakiri reports no models, plus whether generated text needs any validation."
    },
    {
      "topic": "states",
      "status": "assumed",
      "note": "Confirmed by the developer: Generate is hidden when no hakiri executable is found. Assumed from the earlier proposal: busy state, empty-diff message, not-ready nextSteps, and failure leaves the box usable."
    },
    {
      "topic": "duplicates",
      "status": "assumed",
      "note": "Assumed: a generation in progress blocks a second request, so double activation starts only one."
    },
    {
      "topic": "volume",
      "status": "assumed",
      "note": "Diffs are bounded by Hakiri\u0027s 200,000-character prompt cap and must be truncated to fit."
    },
    {
      "topic": "deletion",
      "status": "not-applicable",
      "note": "Nothing is deleted while the app runs; the message exists only in the commit box until the developer commits or clears it. Uninstall removes the bundled sidecar with the app folder."
    },
    {
      "topic": "privacy",
      "status": "open",
      "note": "Diffs may contain secrets and are sent to an external AI tool; consent, filtering and retention were not discussed."
    },
    {
      "topic": "quality",
      "status": "open",
      "note": "Where the packaged hakiri.exe comes from is settled (built from a local clone with a configurable source path). Still open: what fills the model picker\u0027s list, whether the build stops or carries on when hakiri.exe cannot be produced, code-signing the bundled binary, generation timing and accessibility."
    }
  ],
  "assumptions": [
    "The Hakiri clone path is passed to the installer build as a script parameter, falling back to an environment variable and then a sibling ..\\hakiri folder.",
    "The installer build runs \u0060dotnet publish\u0060 for the Hakiri sidecar as a self-contained, single-file, win-x64 build and copies the resulting hakiri.exe into src-tauri/target/release, where the .iss already collects files.",
    "The produced hakiri.exe stays in the ignored build output and is not committed to git.",
    "The installer bundles hakiri.exe beside the app, and HAKIRI_BIN or PATH is only a development fallback when the bundled file is absent.",
    "The executable lookup order is the app\u0027s own folder, then HAKIRI_BIN, then PATH.",
    "Activating Generate replaces whatever is currently in the message box; no confirmation prompt is required because the text stays editable.",
    "The message is taken from the sidecar\u0027s \u0060result.text\u0060 after trimming surrounding whitespace and code fences.",
    "Changed files include untracked new files, so the diff prompt must cover them rather than relying on \u0060git diff HEAD\u0060 alone.",
    "Generate is hidden only when no hakiri executable is found; if the executable is found but no AI tool is signed in, Generate stays visible and the failure carries the sidecar\u0027s nextSteps text.",
    "The commit-message model choice is stored in tinkerdeck.json under a Hakiri section keyed by use (commit messages); a blank choice means use Hakiri\u0027s configured model, and old settings files still load without migration.",
    "The picker\u0027s options are the model identifiers Hakiri makes available; if Hakiri reports none, the developer can type an identifier.",
    "At most one commit-message generation runs at a time."
  ],
  "roles": [
    "Developer using Tinkerdeck locally: selects changed files, writes or generates the commit message, optionally picks the Hakiri model for commit messages, and commits."
  ],
  "outOfScope": [
    "Code-signing or publishing the hakiri.exe binary; the installer build only produces it locally from an existing clone",
    "Installing the .NET SDK or creating the local Hakiri clone on the build machine",
    "Structured or schema-constrained output from the sidecar",
    "Changing how git_commit or \u0060git commit -F -\u0060 works",
    "Generating or committing a message without the developer activating a control",
    "A developer-editable editor for commit-message rules or system prompt; commit-message guidance stays fixed in the app",
    "Model pickers or settings for Hakiri uses other than commit messages in this build"
  ],
  "nonFunctional": [
    {
      "area": "security",
      "statement": "Only the selected changed files\u0027 diff is sent, and only after the developer activates Generate; the exchange is local stdin/stdout with the sidecar process.",
      "acceptance": "No request leaves the app before Generate is activated, and no file outside the selected changes is read for the prompt."
    },
    {
      "area": "security",
      "statement": "The installed app starts hakiri.exe from its own application folder before considering HAKIRI_BIN or PATH, so a stray hakiri earlier on PATH cannot replace the bundled sidecar.",
      "acceptance": "On an installed copy with a different hakiri placed earlier on PATH, the bundled sidecar is the one started."
    },
    {
      "area": "reliability",
      "statement": "A missing, broken or unconfigured Hakiri never prevents the developer from typing a message and committing manually; when the executable is missing, Generate is simply not shown.",
      "acceptance": "With Hakiri absent, the commit screen still opens, the message box still accepts typing, and committing still works; with Hakiri present but not ready, Generate is shown and the failure reports nextSteps."
    },
    {
      "area": "performance",
      "statement": "Generation runs asynchronously so the commit screen stays responsive while waiting.",
      "acceptance": "The message box accepts typing and the busy state is visible while a generation is pending."
    },
    {
      "area": "configuration",
      "statement": "The commit-message model choice is saved per use in the existing settings file, so it persists across restarts without affecting other settings or other Hakiri uses.",
      "acceptance": "After a restart the commit-message model is still selected, and unrelated saved settings are unchanged."
    }
  ],
  "risks": [
    "The installer build now depends on a local Hakiri clone and the .NET SDK; if either is missing, a release must decide whether to fail or ship without the feature, and that decision is still open.",
    "A self-contained single-file publish of hakiri.exe adds roughly 60-80 MB before compression, so the installer grows noticeably.",
    "Sending a source diff to an external AI tool can expose secrets or proprietary code.",
    "Free-text replies may come back wrapped in markdown fences or quotes and need cleaning before use.",
    "Bundling hakiri.exe widens the installer\u0027s update and uninstall surface; a stale or missing copy after self-update would surface as Generate being hidden or failing.",
    "Hakiri may not report a list of model identifiers, so the picker\u0027s options are uncertain and may need a typed identifier or a fixed list instead of a reported list.",
    "A model saved for commit messages may later be removed or renamed in Hakiri, leaving generation failing until the developer changes the choice."
  ],
  "tensions": [
    {
      "requirements": [
        "R1",
        "R5"
      ],
      "scenario": "A change touches thousands of lines, so the diff has to be truncated to stay under 200,000 characters. The developer expects a message that describes the whole change, but the proposed message can only reflect the part of the diff that survived truncation."
    }
  ],
  "glossary": [
    "Hakiri: the AI commit-message library this app can only reach through its sidecar, not as a package.",
    "Sidecar: the separate \u0060hakiri\u0060 executable bundled in the application folder and started over stdin/stdout.",
    "Hakiri clone: a local checkout of the Hakiri source tree from which the installer build produces hakiri.exe.",
    "JSON-RPC 2.0: the newline-delimited request/response protocol spoken with the sidecar.",
    "Diff: the textual list of changed lines for the selected files in the working tree.",
    "Generate: the control that asks Hakiri for a message and fills the commit message box; it is shown only when a hakiri executable is found.",
    "Model picker: the control beside Generate that chooses which Hakiri model writes commit messages.",
    "Per-use model setting: a saved model choice keyed by what Hakiri is being used for (currently commit messages), so other uses can choose differently.",
    "Inno Setup installer: the Windows installer that copies tinkerdeck.exe and the bundled hakiri.exe into {app}, and that the self-update runs silently."
  ]
}
```

## What was said since you last looked

**Developer:** Dropdown built from models hakiri reports

**Assistant:** Re-checked the sidecar source this time, and it changes one thing: hakiri does not report a list of models, so a dropdown built from 'models hakiri reports' has nothing to list.

What `setup`/`refresh` actually return is `tools` (each with id, title, found, version, command, auth, ready, nextSteps) plus `selectedTool` (docs/sidecar-protocol.md section 6.2; SidecarServer.cs, SetupJson and ToolJson). The only model values in the whole protocol are the `model` you send in, and `models` in the `ask` result - which names the model that answered, not the ones available (SidecarServer.cs, ResultJson; section 6.3 result example `"models":["sonnet"]`). `hello`'s capabilities list has no model catalog either. So there is no call that returns model ids.

That means the picker's list has to come from us. Three honest ways to do it, below. Everything else is settled: the choice is stored per use as `hakiri.commitMessage.model` in tinkerdeck.json, Generate reads it and passes it as `model` in `ask`, and blank means hakiri's own default. The commit path is not touched.

Which one do you want?

**Developer:** look at how devteam (D:\work\nyingi\code\systems\DevTeam) which hakiri is pulled from determines the available models

**Assistant:** I did not get to look. Every attempt to read D:\work\nyingi\code\systems\DevTeam was refused this turn: the shell only allowed git and devteam db commands (Test-Path/Get-ChildItem were denied), and the read tool rejected the DevTeam directory. So I cannot tell you yet how DevTeam works out which models are available, and I will not guess at it in a note.

What I would look at, first thing next turn: DevTeam's own code that talks to hakiri (search for 'hakiri' and for 'model' in the same files), and whether the list comes from a config file, a hardcoded table, or something hakiri returns that I have not seen. If the answer is a hardcoded list in DevTeam, that settles it: we copy the same list shape into lite-commander's per-use setting. If it is read from a file, we do the same. If it is something hakiri returns, my earlier reading of the sidecar (N27/N28) missed a method and I would want to see the exact call.

Could you either allow me to read that folder, or paste the file in DevTeam that decides, or names the models? That is the only open point; the rest of the feature is ready to build as agreed.

**Developer:** you have my permission to read the devteam dir

**Assistant:** I still could not read the DevTeam folder this turn, even with your permission. The developer-side shell is locked to git and 'devteam db' commands only, so Test-Path/Get-ChildItem were refused, and the read/glob/grep tools on D:\work\nyingi\code\systems\DevTeam were rejected too. So I have no fresh answer on how DevTeam works out which models are available; I will not guess.

The permit is on your side but not on the tool side, so it did not take effect. That is the only thing in the way.

If you can drop the file(s) into this project (or paste the relevant snippet), I can read them directly. The file I want is DevTeam's code that talks to hakiri - search for 'hakiri' and 'model' in the same file - plus any config or constant table that holds model ids. That is enough to settle whether the picker list comes from a hardcoded table, a config file, or something hakiri returns that I missed.

Everything else is settled and ready to build: Generate on the commit screen fills an editable box from a diff of the selected paths plus untracked files, sent to `hakiri --stdio`; the choice is stored per use as hakiri.commitMessage.model in tinkerdeck.json; Generate is hidden when no hakiri exe is found; the commit path is untouched; the installer gets a -HakiriSrc publish step plus one [Files] line.

The one open point is still where the picker's options come from. My earlier reading of the sidecar found no method that lists models (only tools + selectedTool from setup/refresh, and `models` in the ask result naming who answered).

## What the assistant has confirmed in the code

- No Hakiri reference exists in the app's own code; only in .devteam planning records.
- The app is Tauri + React + Rust; there is no .NET project, so `dotnet add package` has nothing to apply to.
- The commit message is entered by hand and passed verbatim to `git commit -F -`; nothing inspects the changed files to compose it.
- The blocker R5 was waiting on now exists: Hakiri.Sidecar 0.3.0 ships the JSON stdin/stdout wrapper. Auto-composed commit messages are still unbuilt in this app.
- The way to reach Hakiri is an out-of-process child: host spawns `hakiri --stdio` and speaks newline-delimited JSON-RPC 2.0 over its stdin/stdout.
- The sidecar's `ask` accepts prompt, system, model, toolId, workingDirectory, timeoutSeconds, stream, sessionId, maxOutputTokens, maxCostUsd and metadata, and returns text, structured, usage, sessionId.
- No structured output over the sidecar: `ask` never sets a response schema, so `structured` is always null and the commit message must be parsed out of free text by the app.
- The sidecar is read-only and caps the prompt at 200,000 characters, so the app must send the diff itself and truncate it.
- Hakiri publishes no binary: no GitHub releases and nothing on NuGet, so the sidecar has to be built from source with dotnet publish and placed on PATH or pointed at by HAKIRI_BIN.
- Hakiri still depends on a tool the user must install and sign in to; `setup` reports readiness and nextSteps, which the host is expected to show.
- This app has no bundled sidecar and no active Tauri bundler; shipping is done by an Inno Setup installer, so bundling hakiri.exe would be an installer change.
- The Rust backend already spawns external processes with std::process::Command, so hosting a sidecar follows an existing pattern.

## How to update

- Revise, do not restart. Keep every existing requirement id stable; add new ones after the highest. Change a requirement's words when the developer changed their mind; remove one only when they withdrew it.
- Write only what the developer said or clearly agreed to. Never invent a requirement. A topic is **answered** only when the developer said it, **assumed** only when you must choose a default (write it in 'assumptions'), **not-applicable** with a reason, otherwise **open**.
- It is normal for most topics to be open early on. Do not ask questions: leave 'ask' and 'questions' empty. Use the second shape below (the one that delivers requirements), even when topics are still open.
- Report every topic below in 'coverage'. A requirement may be unfinished (no acceptance yet) while it is being talked through.

### Topics

- **users**: Who uses this, and with which roles or permissions
- **data**: What information is stored: fields, formats, limits, uniqueness, required or optional
- **permissions**: Who may see or change which records (ownership, sharing)
- **validation**: What counts as invalid input, and what the person sees when it happens
- **states**: Empty, loading, error and success behaviour on every screen
- **duplicates**: Double submits, duplicates, and two people changing the same thing
- **volume**: How much data to expect: lists, searching, sorting, paging
- **deletion**: What deleting means (gone for good or recoverable) and what depends on it
- **privacy**: Personal or sensitive data: who may see it and how long it is kept
- **quality**: Non-functional expectations: security, accessibility, performance, reliability

## Write the result

Write one JSON object to `D:\work\nyingi\code\systems\lite-commander\.devteam\talk\t-20261129-083955-2f51\requirements.json` and write nothing else, in this shape:

Either ask ONE question (when something important is still open):

{
  "summary": "",
  "requirements": [],
  "questions": [],
  "ask": {
    "text": "Should a customer be visible only to the user who added it, or to everyone who is signed in?",
    "why": "It decides who can see, change and delete each customer.",
    "topic": "permissions",
    "options": [
      { "label": "Only the user who added it", "consequence": "Each person has their own private list.", "recommended": true },
      { "label": "Everyone who is signed in", "consequence": "One shared list for the whole team." }
    ]
  },
  "coverage": [
    { "topic": "users", "status": "answered", "note": "" },
    { "topic": "permissions", "status": "open", "note": "" }
  ],
  "assumptions": []
}

Or, when no topic is open, deliver the requirements (written for a junior developer who knows the language but not this business):

{
  "summary": "One paragraph: what the feature does, for whom, and why.",
  "roles": ["Signed-in user: adds and looks up their own customers"],
  "requirements": [
    {
      "id": "R1",
      "text": "A signed-in user can create a customer with a name and an email address.",
      "rationale": "The business needs one place that says who its customers are, so nobody keeps their own list.",
      "acceptance": ["Saving with a valid name and email shows the customer in the list", "Saving without a name shows a message next to the name field"],
      "edgeCases": ["Pressing Save twice quickly creates only one customer", "An email that differs only in capital letters counts as the same email"],
      "pitfalls": ["A failed save must not leave a half-created customer behind"],
      "rules": ["API-003"],
      "facts": [{ "subject": "customer name", "attribute": "length", "op": "at-most", "value": "100", "unit": "characters" }]
    }
  ],
  "outOfScope": ["Importing customers from a file", "Sharing a customer with another user"],
  "nonFunctional": [
    { "area": "performance", "statement": "The customer list opens in under one second for 1,000 customers.", "acceptance": "A list of 1,000 customers renders in under 1 second." }
  ],
  "risks": ["Two people may add the same customer at the same time."],
  "tensions": [ { "requirements": ["R2", "R4"], "scenario": "Alice wants every customer on one page; Bob has ten thousand customers and needs the page to open in under a second." } ],
  "glossary": ["Customer: a person or business the company serves."],
  "questions": [],
  "coverage": [
    { "topic": "users", "status": "answered", "note": "" },
    { "topic": "volume", "status": "assumed", "note": "Up to a few hundred customers per user." },
    { "topic": "privacy", "status": "not-applicable", "note": "Only a name and a business email are stored." }
  ],
  "assumptions": ["A list shows 20 customers per page."]
}

Every requirement needs a rationale, at least one edge case and at least one acceptance criterion; 'rules' lists the house rule IDs that apply (only IDs from the rules shown above). Edge cases and pitfalls describe behaviour that must hold, never how to build it.
'tensions' lists only pairs of your own requirements that could plausibly pull in opposite directions (more of one means less of the other), each with a scenario of two or three sentences using the requirements' own subject matter and numbers; leave it empty when none do. Never list a pair just to be safe.
'coverage' must contain every topic listed above.
