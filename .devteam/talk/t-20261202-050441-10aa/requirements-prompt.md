# Keep the requirements up to date

A developer is talking with an assistant about a feature. You do not talk to them. You quietly keep the written requirements up to date from what has been said, so that when they decide to build, the requirements are already agreed.

## The requirements so far

```json
{
  "summary": "The developer wants both keyboard-driven navigation and search in the app built together as one piece: a Ctrl\u002BP quick-open palette to jump to files by name in the current workspace, and a Ctrl\u002BShift\u002BF search across the contents of every file in that workspace. The assistant confirmed that neither exists today, that the command palette only filters fixed action names, that the explorer only reads one directory level, and that any new shortcut must go through the shared app shortcut registry so a focused terminal does not swallow it. The assistant proposed one tree-walk backend command that skips .git, node_modules and target and respects the existing hidden-files setting. One scope question is unsettled: whether both searches cover only the open workspace or every registered workspace. Workspace size, result limits and performance targets are still not agreed. Ctrl\u002BF in-file find appears to work through the editor already; if it truly does nothing it is a separate defect.",
  "requirements": [
    {
      "id": "R1",
      "text": "A user can press Ctrl\u002BP to open a quick-open palette, type part of a file name, and open the matching file from the current workspace.",
      "acceptance": [
        "Pressing Ctrl\u002BP opens the quick-open palette.",
        "Typing a file name fragment lists matching files from the current workspace.",
        "Choosing a result opens that file in the editor."
      ],
      "rationale": "Finding a file by clicking through the file tree is slow; a keyboard-first quick open lets the user jump straight to a file without leaving the keyboard.",
      "derivedFrom": "",
      "edgeCases": [
        "When no file matches, the palette shows an empty state and stays open.",
        "Pressing Escape closes the palette without changing the open file.",
        "Ctrl\u002BP works even when keyboard focus is inside the integrated terminal."
      ],
      "pitfalls": [
        "Pressing Ctrl\u002BP while the integrated terminal has focus must still open the palette instead of being consumed by the terminal.",
        "The palette must not fall back to the operating-system file picker."
      ],
      "rules": [],
      "facts": []
    },
    {
      "id": "R2",
      "text": "A user can press Ctrl\u002BShift\u002BF to search text across the contents of all files in the current workspace and see which files and lines match.",
      "acceptance": [
        "Pressing Ctrl\u002BShift\u002BF opens a workspace search view.",
        "Entering a search term lists the files that contain it together with their matching lines.",
        "Selecting a match opens the file at the matching line."
      ],
      "rationale": "The user needs to find where something is defined or used across the whole project, not only in the file that is currently open.",
      "derivedFrom": "",
      "edgeCases": [
        "A search with no matches shows a clear no-results message.",
        "A search that is still running shows a loading state and can be cancelled.",
        "Binary or unreadable files are skipped without breaking the search.",
        "Generated and vendor directories such as .git, node_modules and target are skipped, and files hidden by the existing hidden-files setting are not searched."
      ],
      "pitfalls": [
        "Pressing Ctrl\u002BShift\u002BF while the integrated terminal has focus must still open workspace search instead of being consumed by the terminal.",
        "Workspace search must walk the whole workspace, not stop at the one directory level the explorer listing reads."
      ],
      "rules": [],
      "facts": []
    },
    {
      "id": "R3",
      "text": "A user can press Ctrl\u002BF to find text within the currently open file and move between matches.",
      "acceptance": [
        "Pressing Ctrl\u002BF opens the find box for the currently open file.",
        "Typing a term highlights its matches in the open file and shows the match count.",
        "Pressing Enter moves to the next match."
      ],
      "rationale": "The developer reports that Ctrl\u002BF does not find text in the open file, even though the editor already advertises find and replace.",
      "derivedFrom": "",
      "edgeCases": [
        "A term with no matches in the open file shows a no-results indication and leaves the file unchanged.",
        "Closing the find box leaves the file and its contents unchanged."
      ],
      "pitfalls": [
        "If in-file find truly does nothing, treat it as a separate in-file defect and do not conflate it with workspace-wide search."
      ],
      "rules": [],
      "facts": []
    }
  ],
  "questions": [],
  "coverage": [
    {
      "topic": "users",
      "status": "open",
      "note": "Who may use the app and whether there are distinct roles was not discussed."
    },
    {
      "topic": "data",
      "status": "open",
      "note": "Whether search covers only the open workspace or every registered workspace was raised and is undecided; whether search indexes files or reads them on demand is also undecided."
    },
    {
      "topic": "permissions",
      "status": "open",
      "note": "Not discussed; the app is being talked about as working against a local workspace."
    },
    {
      "topic": "validation",
      "status": "open",
      "note": "Empty queries, regular-expression input and binary files were not discussed."
    },
    {
      "topic": "states",
      "status": "open",
      "note": "R1 empty state and R2 loading and cancel are described, but error behaviour and success affordances elsewhere were not discussed."
    },
    {
      "topic": "duplicates",
      "status": "not-applicable",
      "note": "The feature reads and opens existing files; it creates no records, so duplicate submission does not apply."
    },
    {
      "topic": "volume",
      "status": "open",
      "note": "Open workspace versus all registered workspaces changes the amount of data searched; workspace size, result limits, sorting and paging were not discussed."
    },
    {
      "topic": "deletion",
      "status": "not-applicable",
      "note": "Quick open and search delete nothing."
    },
    {
      "topic": "privacy",
      "status": "open",
      "note": "Whether source contents are sensitive and how search results are retained was not discussed."
    },
    {
      "topic": "quality",
      "status": "open",
      "note": "Performance targets and accessibility expectations were not agreed, and walking a large workspace on every search could be slow."
    }
  ],
  "assumptions": [
    "Quick open and workspace search are built together as one piece of work, not delivered separately.",
    "Unless the developer says otherwise, both searches operate on the folder currently open in the app.",
    "The existing hidden-files setting governs whether hidden files are included in search."
  ],
  "roles": [
    "Developer using the app to navigate and edit a code workspace"
  ],
  "outOfScope": [
    "Replacing text across the workspace (find and replace).",
    "Searching files outside the folder currently open in the app, unless the open scope question resolves otherwise.",
    "Remembering search terms after the app restarts.",
    "Using the operating-system file picker as a substitute for quick open."
  ],
  "nonFunctional": [],
  "risks": [
    "The written spec deliberately excluded project-wide search, so adding Ctrl\u002BShift\u002BF reverses a recorded decision and may need spec sign-off.",
    "It is undecided whether search spans the open workspace only or every registered workspace, which changes performance and privacy expectations.",
    "Large workspaces may make name filtering in quick open or content search slow.",
    "Shortcuts added outside the shared registry will be swallowed when the integrated terminal has focus."
  ],
  "tensions": [],
  "glossary": [
    "Workspace: the folder currently open in the app.",
    "Quick open: a keyboard palette that filters file names in the workspace and opens the selected file.",
    "Workspace search: a search across the contents of every file in the workspace.",
    "In-file find: a search within the currently open file."
  ]
}
```

## What was said since you last looked

**Developer:** Toggle on/off all registered workspaces via some appropriate ui element, as fast as possible and context i.e workspace, path snippet e.t.c should be included in options show

**Assistant:** Got it — one toggle shared by quick file open and content search, switching between the open workspace and every registered workspace, with each result showing workspace name, relative path, and (for text search) the matching line/snippet. That is buildable without new backend data: each workspace already has a name and a root (src/state/model.ts:34-36) and the App holds the full list (src/App.tsx:133,511). I will reuse the Files header's aria-pressed toggle (src/features/explorer/ExplorerPanel.tsx:419-427) for the on/off control, and the existing hidden-folder list (node_modules, .git, target, dist) for the tree walk (src-tauri/src/features/explorer/mod.rs:14). One row-layout change is needed: today a palette row is label + one trailing hint (CommandPalette.tsx:100-125, module.css:87-93), so workspace/path/snippet need their own fields. Confirm the default scope below and I will build it.

## What the assistant has confirmed in the code

- Ctrl+P is not registered as an app shortcut; the registry and matcher only know Ctrl+B, F5, Ctrl+Shift+P and Ctrl+Alt+T.
- The command palette filters a fixed list of action labels only; it has no file list. Its "Open file…" action runs the OS file picker, not a quick-open search.
- There is no project-wide content search backend: the explorer exposes a single-level listing command, which uses one read_dir, and a repository-wide grep found no tree walk or file-content search.
- The written spec explicitly excluded project-wide search, so adding Ctrl+Shift+F reverses a recorded decision.
- TerminalHost passes a key back to the app only when isAppShortcut matches, so any new Ctrl+P / Ctrl+Shift+F binding must be added to the shared shortcut registry or a focused terminal will consume it.
- The Files explorer is rooted at the selected workspace's root and every workspace has a root field, so "the current workspace" is a well-defined scope for search.
- The app-level keydown listener returns early for any key matchShortcut does not know, so unbound keys such as Ctrl+F reach the focused editor normally.
- Each workspace already carries a display name and a root path, and App holds the whole workspace list, so results can be labelled and grouped by workspace with no new backend data.
- There is an existing toggle control to copy: the Files header's aria-pressed button that flips hidden files on and off.
- The hidden-folder list is four names — node_modules, .git, target and dist — so a tree walk should reuse HIDDEN_NAMES rather than invent a new list.
- A command-palette row can only show a label plus one trailing hint (shortcut, 'No shortcut', or a reason); workspace name, relative path and a snippet need new row fields and markup.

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

Write one JSON object to `D:\work\nyingi\code\systems\lite-commander\.devteam\talk\t-20261202-050441-10aa\requirements.json` and write nothing else, in this shape:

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
