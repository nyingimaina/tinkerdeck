# Keep the requirements up to date

A developer is talking with an assistant about a feature. You do not talk to them. You quietly keep the written requirements up to date from what has been said, so that when they decide to build, the requirements are already agreed.

## Your previous attempt was rejected

- lite-commander: src/App.features.test.tsx was changed. Write only requirements.json.

## The requirements so far

None yet. Start them from what was said below.

## What was said since you last looked

**Developer:** Are we already using dotnet add package Hakiri.Toolkit --version 0.2.0 to auto compose commit messages by looking at changed files and patterns they introduced?

**Assistant:** No. Nothing in this app uses Hakiri, and `dotnet add package` can't even be run here: this is a Tauri app (React + Rust) with no .NET project anywhere in the repo.

What I checked:
- Searching the whole repo for "Hakiri" finds it only in the .devteam planning records, never in `src/`, `src-tauri/` or `package.json`. Git history has no commit mentioning it either (`git log --grep=Hakiri` is empty).
- The commit message box is plain typing: `src/features/git/ChangesView.tsx:56-63` is just a textarea bound to local state, and it is sent as-is through `git_commit` (`src-tauri/src/commands.rs:348-352`) into `git commit -F -` (`src-tauri/src/git.rs:479-481`). All it does is refuse an empty message (`git.rs:461`). No file inspection, no pattern detection, no message generation.
- The .devteam notes treat this as an agreed but unbuilt feature, "R5", explicitly deferred: "Hakiri-generated default commit message... waits for the Hakiri JSON stdin/stdout wrapper" (`.devteam/runs/20261129-064257/feature-request.md:103-104`), which also says "Lite-commander has no .NET code or sidecar".
- There is no `*.csproj`/`*.sln`/`*.cs` in the tree at all.

So the feature is: a button on the commit screen that fills the message box from the changed files, still editable. The open practical question is how this Rust/React app is supposed to reach a .NET library at all.

**Developer:** read https://github.com/nyingimaina/hakiri and see info about the cli that allows for stdin and stdout

**Assistant:** Yes — and it is a separate executable, not a package you add to the app.

The repo lists `Hakiri.Sidecar`: "`hakiri` executable: JSON-RPC 2.0 over stdin/stdout for non-.NET apps" (README, Packages table). The protocol doc says the host starts `hakiri --stdio` once, writes one JSON object per line to stdin, reads one per line from stdout, and logs go to stderr (docs/sidecar-protocol.md, sections 1-2). Methods are hello, setup, refresh, ask, cancel, install, shutdown, ping. `ask` takes prompt, system, model, workingDirectory, timeoutSeconds, stream, sessionId, budgets and metadata, and returns text, usage, sessionId (section 6.3). Events stream as text/thinking/tool-*/usage/completed/failed (section 7).

Three things change the design:
1. The sidecar has no schema option. `ask` never sets a response schema, so `structured` comes back null every time (Hakiri.Sidecar/SidecarServer.cs, HandleAskAsync and ResultJson; the params table in 6.3 has no schema field). Structured output exists only inside .NET (AiTask.ResponseSchema, docs/examples.md section 7). So we get a plain string and must trim and clean it ourselves.
2. It will not read your repo for you: policy is hard-coded `AiPolicy.ReadOnly` and the prompt is capped at 200,000 characters (same HandleAskAsync). The diff has to go in the prompt, bounded and truncated by us.
3. It still needs a real AI tool installed and signed in (Claude Code, opencode, Codex, Gemini, Ollama or an OpenAI key). `setup` returns `ready` plus `nextSteps` and the app must show those (section 6.2).

And it is not published yet. The releases page says "There aren't any releases here", and the changelog says "The packages are not yet published to NuGet". The Rust example builds it with `dotnet publish src/Hakiri.Sidecar -c Release -r win-x64 --self-contained true -p:PublishSingleFile=true`, then puts `hakiri` on PATH or points `HAKIRI_BIN` at it. So `dotnet add package Hakiri.Toolkit --version 0.2.0` was a different thing anyway: Toolkit is the library, and 0.2.0 predates the sidecar (0.3.0 added it).

So the issue is clear. ChangesView has a plain textarea (src/features/git/ChangesView.tsx:56-63) whose text is sent verbatim through `git_commit` (src-tauri/src/git.rs:460-481). We want a Generate button beside it that sends the selected files' diff to `hakiri --stdio`, reads `result.text`, and fills the box, still editable. The app already spawns child processes this way elsewhere (src-tauri/src/git.rs:79, src-tauri/src/engine.rs:567), so the plumbing fits.

One thing I cannot read my way to is how you want `hakiri.exe` to reach the machine; that decides the shape of the work. That is my one question below. If you would rather just say "build it", I will start with the PATH lookup and leave the packaging question open.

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
