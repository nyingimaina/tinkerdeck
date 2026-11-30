# Keep the requirements up to date

A developer is talking with an assistant about a feature. You do not talk to them. You quietly keep the written requirements up to date from what has been said, so that when they decide to build, the requirements are already agreed.

## The requirements so far

```json
{
  "summary": "The developer agreed that the x on a workspace\u0027s \u003E_ Console tab should hide the console group rather than close it, so that the shells keep running and keep their scrollback. This reuses the existing Hide console path: a terminal is selected, the console group is visually hidden, the xterms stay mounted and running, nothing is stopped and no confirmation is shown. The only undecided point is a workspace with no console instances, where the hide path has no terminal to select and the x would currently do nothing.",
  "requirements": [
    {
      "id": "R1",
      "text": "A workspace\u0027s \u003E_ Console tab carries a close control (x), like the editor tabs in the same strip. Choosing it hides the console group without closing, stopping or prompting; every console keeps running and keeps its scrollback.",
      "acceptance": [
        "Choosing the x on the \u003E_ Console tab hides the console group and leaves another workspace tab showing.",
        "After choosing x, every console that was listed is still running.",
        "After choosing x, each hidden console still shows its previous scrollback when it is shown again.",
        "Choosing x never shows a close or stop confirmation, even when a shell is running."
      ],
      "rationale": "The developer wants the console out of the way without losing running shells or their output, so the tab\u0027s x must act as a hide, not a close.",
      "derivedFrom": "",
      "edgeCases": [
        "A shell that is mid-command when the console is hidden keeps running and keeps producing output while hidden.",
        "Showing the console again restores each shell\u0027s previous scrollback rather than starting a new shell."
      ],
      "pitfalls": [
        "Reusing the close/stop path would kill a running shell; the tab x must always take the hide path instead."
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
      "note": "The change is a workspace UI control; no distinct user or role has been discussed."
    },
    {
      "topic": "data",
      "status": "not-applicable",
      "note": "No new data is stored; the control only shows or hides consoles that already exist."
    },
    {
      "topic": "permissions",
      "status": "open",
      "note": "Who may hide the console has not been discussed."
    },
    {
      "topic": "validation",
      "status": "not-applicable",
      "note": "The x takes no input, so there is nothing to validate."
    },
    {
      "topic": "states",
      "status": "open",
      "note": "Success is agreed: the console is hidden and the shells keep running with their scrollback. The empty case (a workspace with no console instances, where the x would do nothing) is still undecided."
    },
    {
      "topic": "duplicates",
      "status": "not-applicable",
      "note": "Hiding shows or hides consoles that already exist; no record is created, so duplicates do not arise."
    },
    {
      "topic": "volume",
      "status": "not-applicable",
      "note": "The change does not alter how many consoles exist or how much output is held; it only hides them."
    },
    {
      "topic": "deletion",
      "status": "answered",
      "note": "The x does not delete anything: it hides the console group, shells keep running and scrollback is retained. The zero-terminal case is covered under states as still undecided."
    },
    {
      "topic": "privacy",
      "status": "not-applicable",
      "note": "The control only toggles visibility of consoles that are already open; it adds no storage, copying or sharing of console output."
    },
    {
      "topic": "quality",
      "status": "open",
      "note": "No accessibility, performance or reliability expectation has been agreed for the new x control."
    }
  ],
  "assumptions": [],
  "roles": [],
  "outOfScope": [
    "Changing how individual consoles are closed from the console side list.",
    "Closing or stopping any shell from the \u003E_ Console tab."
  ],
  "nonFunctional": [],
  "risks": [
    "In a workspace with no console instances there is no terminal to select for the hide path, so the x may do nothing; that case is still undecided."
  ],
  "tensions": [],
  "glossary": [
    "\u003E_ Console tab: the fixed tab in a workspace\u0027s tab strip that opens/focuses the console group; it is not itself a shell.",
    "Console group: the collection of consoles shown by the \u003E_ Console tab; it is never started itself.",
    "Console instance: an individual shell listed in the console side list.",
    "Workspace strip: the row of tabs at the top of a workspace, shared by the \u003E_ Console tab and editor tabs.",
    "Hide console: the existing action that selects a terminal to hide the console group while the consoles stay mounted and running; the tab x reuses it."
  ]
}
```

## What was said since you last looked

**Developer:** Hide it anyway, showing the empty-workspace state

**Assistant:** That works. So the × on the >_ Console tab will hide the console group — the same thing Hide console does — leaving every shell mounted and running, and it will also work when the workspace has no terminals: the console goes away and the existing "This workspace has no terminals." empty state shows (App.tsx:955-961; EmptyState.tsx:9-16).

One code detail worth knowing: today hiding works by selecting the first terminal (App.tsx:674-679), so with zero terminals there is nothing to select and Hide console is disabled (App.tsx:1032-1034). To hide anyway, the selection has to be cleared rather than moved to a terminal. The launcher already treats an empty selection as "no terminal" (useLauncher.ts:128-134, 164-168), so clearing it makes selectedTerminalId null and onConsole false (App.tsx:506) — which is exactly what reveals the empty state. The consoles stay mounted either way, so nothing stops running (App.tsx:1009-1021).

So the build is: put an × on the Console tab like editor tabs have (TabStrip.tsx:76-88 vs 95-104), and give the hide path a no-terminal branch that clears the selection. I'll also enable the existing Hide console button in an empty workspace so the two hide paths agree — tell me if you'd rather leave that button disabled.

Everything else stays as it is: no shell is closed, stopped or prompted, and Console 1 keeps its disabled × in the side list. Ready to build whenever you say.

## What the assistant has confirmed in the code

- The >_ Console tab in the workspace strip has no close control, while editor tabs in the same strip do have an x.
- Hiding the console is implemented by selecting a terminal; the console xterms stay mounted and running, only visually hidden.
- In the side list, the first console's close button is deliberately disabled with the title 'The first console always stays open'; every later console closes normally.
- The BRS specifies Console as the last fixed tab of a workspace and says console instances close with x (asking first if running), but says nothing about closing the Console tab group itself.
- The Console group has no x because hiding, not closing, is the intended behaviour; the developer confirmed hide-and-keep-running.
- The >_ Console tab in the strip is the tab group, not a shell: it is 'never started itself' and selecting it only opens/focuses the group; individual consoles are closed from ConsoleNav, not the strip.
- Hiding the strip Console group is a separate mechanism from closing: selecting another tab or Hide console hides it while the xterms stay mounted and running (R8); selecting a terminal is the documented hide path.
- Hiding the console works by selecting a terminal; in a workspace with zero terminals there is no target, so Hide console is disabled and the console cannot currently be hidden.
- Selecting an editor tab also visually hides the console while the console stays the selected terminal underneath, because the editor takes tab priority.
- The empty-workspace state is the EmptyState 'This workspace has no terminals.' with an 'Add a terminal' button, rendered only when the workspace has zero terminals, the console is not selected, and no workspace editor is active.
- Hiding the console currently works by selecting the workspace's first terminal; with zero terminals hideConsole does nothing and the ConsoleNav Hide console button is disabled with 'Only workspace: this workspace has no terminals.'
- To hide with zero terminals the selection must be cleared, not moved to a terminal: selectedTerminalId falls back to terminals[0] ?? null, and the code already uses an empty string to mean no selection, so clearing yields null and onConsole becomes false.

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

Write one JSON object to `D:\work\nyingi\code\systems\lite-commander\.devteam\talk\t-20261130-070820-fd44\requirements.json` and write nothing else, in this shape:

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
