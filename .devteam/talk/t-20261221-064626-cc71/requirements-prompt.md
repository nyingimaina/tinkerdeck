# Keep the requirements up to date

A developer is talking with an assistant about a feature. You do not talk to them. You quietly keep the written requirements up to date from what has been said, so that when they decide to build, the requirements are already agreed.

## The requirements so far

```json
{
  "summary": "Terminals that a user does not read regularly can optionally be collapsed out of the tab strip into a floating action button (FAB). The FAB opens a shortcut menu of collapsed terminals so the user can bring any of them back into view, while freeing tab space. The developer asked for the FAB to look beautiful and professional; who sees which collapsed terminals and whether the collapsed set survives a session are still open.",
  "requirements": [
    {
      "id": "R1",
      "text": "A user can collapse an open terminal from the tab strip into a floating action button (FAB), so the terminal no longer takes up tab space but keeps running with its output intact.",
      "acceptance": [
        "Collapsing a terminal removes its tab from the tab strip and adds it as a shortcut in the FAB menu",
        "The collapsed terminal keeps running and its output is preserved"
      ],
      "rationale": "Terminals that no one reads regularly still need to stay alive and reachable, but they should not occupy tab space.",
      "derivedFrom": "",
      "edgeCases": [
        "Collapsing the terminal that is currently selected leaves another visible terminal selected, or none if no other terminal is open",
        "A collapsed terminal that continues producing output stays running and remains reachable from the FAB"
      ],
      "pitfalls": [
        "Collapsing a terminal must not stop its shell or discard its output",
        "Collapsing must be distinguishable from closing, since the existing Close control already hides rather than stops a terminal"
      ],
      "rules": [],
      "facts": []
    },
    {
      "id": "R2",
      "text": "The FAB opens a menu that lists collapsed terminals as shortcut items, and choosing a shortcut brings that terminal back into view as an open tab and selects it.",
      "acceptance": [
        "Activating the FAB shows the collapsed terminals as menu items",
        "Choosing a collapsed terminal from the menu restores its tab in the tab strip and selects it"
      ],
      "rationale": "Collapsed terminals must still be quick to reach, otherwise collapsing would make them hard to find.",
      "derivedFrom": "",
      "edgeCases": [
        "Restoring a collapsed terminal shows the output produced while it was collapsed",
        "Restoring one collapsed terminal leaves the other collapsed terminals available in the FAB menu"
      ],
      "pitfalls": [
        "Restoring a terminal must not reset its shell session or lose its scrollback"
      ],
      "rules": [],
      "facts": []
    },
    {
      "id": "R3",
      "text": "The FAB and its shortcut menu are presented as a beautiful, professional floating control.",
      "acceptance": [
        "The FAB is a floating action button whose look and the look of its opened menu are polished and consistent with the rest of the application"
      ],
      "rationale": "The developer asked for a beautiful professional FAB so the shortcut surface fits a polished tool rather than feeling like a workaround.",
      "derivedFrom": "",
      "edgeCases": [
        "The FAB and its menu stay readable and usable when the window is narrow or when the menu lists several collapsed terminals"
      ],
      "pitfalls": [
        "The FAB must not block tab strip controls or terminal content in a way that prevents normal work"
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
      "note": "Who uses the app and whether they have roles was not discussed."
    },
    {
      "topic": "data",
      "status": "open",
      "note": "What each FAB shortcut item shows and whether the collapsed set is saved across sessions were not decided."
    },
    {
      "topic": "permissions",
      "status": "open",
      "note": "No sharing, ownership or role rules were discussed."
    },
    {
      "topic": "validation",
      "status": "open",
      "note": "No invalid-input or error cases were discussed."
    },
    {
      "topic": "states",
      "status": "open",
      "note": "Empty FAB state, terminal running or stopped indicators, and error behaviour were not discussed."
    },
    {
      "topic": "duplicates",
      "status": "open",
      "note": "Repeated collapse or restore actions and concurrent changes were not discussed."
    },
    {
      "topic": "volume",
      "status": "open",
      "note": "How many collapsed terminals the FAB menu must handle was not discussed."
    },
    {
      "topic": "deletion",
      "status": "open",
      "note": "What uncollapsing or permanently closing a collapsed terminal means was not discussed."
    },
    {
      "topic": "privacy",
      "status": "open",
      "note": "Whether shortcut items expose terminal titles or output, and to whom, was not discussed."
    },
    {
      "topic": "quality",
      "status": "open",
      "note": "The FAB was asked to look beautiful and professional; accessibility, performance and reliability expectations were not discussed."
    }
  ],
  "assumptions": [],
  "roles": [],
  "outOfScope": [],
  "nonFunctional": [
    {
      "area": "quality",
      "statement": "The FAB and its collapsed-terminal menu look beautiful and professional, matching the application\u0027s visual style.",
      "acceptance": "Visual review of the FAB and the open menu confirms a polished, professional appearance consistent with the application."
    }
  ],
  "risks": [
    "The existing Close control on a terminal tab hides the terminal without stopping its shell; calling the same outcome collapse in the FAB may confuse users about whether the terminal is still running.",
    "Collapsed terminals are currently tracked in memory per workspace, so their shortcut list is lost when the session ends unless the developer decides otherwise."
  ],
  "tensions": [],
  "glossary": [
    "FAB: floating action button; the floating control that opens the shortcut menu of collapsed terminals.",
    "Collapse: moving a terminal out of the tab strip into the FAB while its shell keeps running and its output stays intact.",
    "Collapsed terminal: an open terminal that is not shown as a tab and is reachable from the FAB shortcut menu."
  ]
}
```

## What was said since you last looked

**Developer:** The idea is during config/edit of terminals we can pick between Show In Tab or Show in FAB. And for an already show in Tab terminal the right -click menu would have a move to FAB option. All these would persist permanently such that the item either lived on the Tab or FAB

**Assistant:** That is clear and it fits the code well. TerminalDef (src/state/model.ts:12-31, src-tauri/src/model.rs:11-37) is the saved per-terminal record, so a new field such as placement: "tab" | "fab" (absent = tab for old configs) lives on it and saves with the workspace list. EditPane already renders per-terminal controls and builds each row in draft() (src/features/apps/EditPane.tsx:142-153, 392-401), so a Tab/FAB selector goes there, and the tab right-click menu is a registry in src/features/terminals/tabMenu.ts:128-151, so a "Move to FAB" item is additive. One thing to be aware of: the existing Close on a terminal tab only sets session-only hiddenTerminalIds (src/App.tsx:1116, src/state/useLauncher.ts:213-219), so there would be two ways a terminal is out of the strip unless Close is unified with the new placement; also Console shells are not TerminalDefs (src/state/console.ts:1-17) and cannot carry a saved placement. Before building, one thing changes the whole shape: when you click a terminal in the FAB, where is it shown?

## What the assistant has confirmed in the code

- Hiding a terminal from the tab strip already exists and keeps the shell running with its output intact; the hidden set is per-workspace, in memory only, and restored today only from the sidebar.
- There is no floating action button or collapsed-terminal tray anywhere; the only terminal shortcut surface is the zen taskbar, a full-width strip shown only while zen mode is on.
- Hidden terminals are still listed in the sidebar workspace tree, so a FAB would add quick access rather than be the only way back.
- Terminals are saved records (TerminalDef) in both TS and Rust; a persisted Tab/FAB placement would be a new field there, defaulting to Tab for older configs, and EditPane already maps/saves per-terminal fields.
- The tab strip right-click menu is a shared registry with per-kind terminal items, so a Move to FAB item is additive; saving its effect needs the same saveWorkspaces call the chooser terminal uses.
- Interactive Console shells are separate session-only instances, not TerminalDefs, so they cannot carry a persisted Tab/FAB placement.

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

Write one JSON object to `D:\work\nyingi\code\systems\lite-commander\.devteam\talk\t-20261221-064626-cc71\requirements.json` and write nothing else, in this shape:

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
