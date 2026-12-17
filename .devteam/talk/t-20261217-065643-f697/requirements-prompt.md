# Keep the requirements up to date

A developer is talking with an assistant about a feature. You do not talk to them. You quietly keep the written requirements up to date from what has been said, so that when they decide to build, the requirements are already agreed.

## The requirements so far

None yet. Start them from what was said below.

## What was said since you last looked

**Developer:** we have a text editor that we use to edit code files, how difficult would it be to do syntax checking? maybe to start off with dart, js/ts, c#, sql and if there are aldready tools that were built  say for vs code that we can borrow, that'd be great rather than rolling new solutions. Of course, we are goind gor the most resource efficient but good solutions

**Assistant:** Not very hard for basic syntax errors, but there is one design choice to make first. The editor is CodeMirror 6 with lazy-loaded language modules (CodeSurface.tsx:16, 233-243), and @codemirror/lint is already in your lockfile as a dependency of lang-javascript (package-lock.json:483, 733-743), so the squiggle UI is essentially already on disk; we only need to feed it diagnostics. The catch with 'borrowing from VS Code' is that VS Code's checkers are language servers/extensions (TypeScript server, Roslyn/OmniSharp, Dart analysis server, SQL LSP), and BRS-app-launcher.md:358 explicitly says language servers are not included. Also, Dart and C# are not in the CodeMirror language-data list (package-lock.json:699-721), so those need either lightweight parsers (e.g. tree-sitter WASM grammars) or an external checker.

For the most resource-efficient start I would do in-editor syntax-only checks: use @codemirror/lint for the squiggles, Lezer's existing parsers for JS/TS/SQL, and add small lazy-loaded grammars for Dart and C#. That gives instant feedback with no extra processes and no bundling. It won't catch type errors or unresolved names. If you want those, the lighter alternative to VS Code servers is to call checkers already installed on the machine (tsc, dart analyze, dotnet/csc, sqlfluff) from Rust in the background, but then the feature only works when those tools exist and needs a project context.

## What the assistant has confirmed in the code

- The editor is CodeMirror 6; language support is loaded lazily by filename via @codemirror/language-data, with no diagnostics wired up.
- @codemirror/lint is already present transitively (pulled in by @codemirror/lang-javascript), so the CodeMirror lint UI layer needs no new dependency, only a diagnostic source.
- Language servers are explicitly excluded by the editor's requirements by decision.
- Dart and C# are recognised in the file-kind table, but the CodeMirror language-data bundle listed in the lockfile has no Dart or C# parser entry.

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

Write one JSON object to `D:\work\nyingi\code\systems\lite-commander\.devteam\talk\t-20261217-065643-f697\requirements.json` and write nothing else, in this shape:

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
