# Keep the requirements up to date

A developer is talking with an assistant about a feature. You do not talk to them. You quietly keep the written requirements up to date from what has been said, so that when they decide to build, the requirements are already agreed.

## The requirements so far

```json
{
  "summary": "The developer reported that input pauses are not captured when .sh scripts are run from Git Bash as the app\u0027s saved command (displayed in the FAB terminal). The desired outcome is that the app detects and reports when such a script is waiting for user input.",
  "requirements": [
    {
      "id": "R1",
      "text": "When a .sh script is run as the app\u0027s saved command in the FAB terminal (Git Bash) and pauses to read user input, the app captures that input pause.",
      "acceptance": [
        "A .sh script launched as a saved command in the FAB terminal (Git Bash) that waits for input results in a captured input pause."
      ],
      "rationale": "The developer reported that these input pauses are currently not captured, so the app misses that the script is waiting for input.",
      "derivedFrom": "",
      "edgeCases": [
        "A .sh script that runs to completion without pausing for input does not produce an input pause.",
        "A .sh script launched as a saved FAB terminal command that pauses for input still produces an input pause even when invoked via a command such as \u0060bash script.sh\u0060 or \u0060./script.sh\u0060."
      ],
      "pitfalls": [
        "Do not treat a script\u0027s ordinary output or runtime as an input pause unless it is actually waiting for input.",
        "Do not skip the input-pause detection just because the script is started by the app\u0027s saved command launcher rather than typed interactively."
      ],
      "rules": [],
      "facts": []
    }
  ],
  "questions": [],
  "ask": {
    "text": "",
    "why": "",
    "topic": "",
    "options": []
  },
  "coverage": [
    {
      "topic": "users",
      "status": "open",
      "note": "The developer refers to running .sh scripts in Git Bash via the app\u0027s saved FAB command but has not defined users or roles."
    },
    {
      "topic": "data",
      "status": "not-applicable",
      "note": "The stated problem is detecting an input pause; no stored records or fields were discussed."
    },
    {
      "topic": "permissions",
      "status": "not-applicable",
      "note": "No ownership, sharing or access-control behaviour was discussed for input-pause capture."
    },
    {
      "topic": "validation",
      "status": "open",
      "note": "What counts as an input pause, and what should happen when one is missed, is not yet defined."
    },
    {
      "topic": "states",
      "status": "open",
      "note": "Only the failure symptom was reported; the expected UI state when a pause is captured is not specified."
    },
    {
      "topic": "duplicates",
      "status": "not-applicable",
      "note": "The feature detects a terminal state and creates no records, so duplicate submissions do not apply."
    },
    {
      "topic": "volume",
      "status": "open",
      "note": "No expectations were given for how many scripts, pauses or concurrent Git Bash sessions must be supported."
    },
    {
      "topic": "deletion",
      "status": "not-applicable",
      "note": "No data is stored or deleted by this feature."
    },
    {
      "topic": "privacy",
      "status": "open",
      "note": "No privacy requirements were stated for script prompts or terminal input."
    },
    {
      "topic": "quality",
      "status": "open",
      "note": "No reliability, latency or compatibility expectations were stated beyond capturing the pause when a saved FAB terminal command runs a .sh script."
    }
  ],
  "assumptions": [],
  "roles": [],
  "outOfScope": [],
  "nonFunctional": [],
  "risks": [
    "The cause of the missed pauses is not yet confirmed; the assistant found several possible contributors: no read hook in interactive Git Bash sessions, the exported read wrapper not reaching some script invocations, pauses initiated by non-read programs, and stdout redirection or piping.",
    "The developer confirmed the script is run as the app\u0027s saved command (FAB terminal), which still receives the Git Bash prelude, but the exact saved command text (e.g. \u0060./script.sh\u0060 or \u0060bash script.sh\u0060) and the script\u0027s shebang are still unknown, so it is unconfirmed whether the script runs under bash (which imports the exported read function) or under sh/another interpreter.",
    "Existing hook tests only exercise read inline in the -c command and do not run a .sh file, so the reported saved-command path is not covered by those tests."
  ],
  "tensions": [],
  "glossary": [
    "Input pause: a script or program stopping to wait for user input from stdin.",
    "Git Bash: the Git for Windows bash terminal.",
    "FAB terminal: the terminal surface in the app that runs a saved command."
  ]
}
```

## What was said since you last looked

**Developer:** When i run it from FAB

**Assistant:** Starting a terminal from the FAB goes through the same launch path as any other saved command (FAB row click -> startTerminal -> runtime::start -> shells::spec), so the Git Bash read hook is preloaded there too (BackgroundTerminalMenu.tsx:70, App.tsx:2109, commands.rs:127-133, runtime.rs:237-241, shells.rs:59-61). That means the hook is lost inside or around the script itself, but I cannot see which of three reasons it is without the script's command text and its first line. The candidates are: (1) the script is run under sh / has a #!/bin/sh shebang, where bash does not import the exported read function (hooks.rs:205) -- this is my best guess; (2) the script pauses via a native program like pause, cmd //c pause, python input(), or git, which the hook does not wrap (docs/stdin-prompts.md:33-36); (3) the script's stdout is piped/redirected so the OSC 697 bytes never reach the terminal (hooks.rs:130). I tried to read the app log/config folder to find the saved command myself but was not allowed. Can you paste the saved command text (e.g. ./script.sh or bash script.sh) and the script's first #!... line? Or tell me which of (1)-(3) matches and I can go straight to building.

## What the assistant has confirmed in the code

- No test runs a .sh script file through the Git Bash hook; the tests only run `read` inline inside the -c command string.
- The hook only wraps the bash builtin `read`; scripts pausing through a native program (`pause`, `cmd //c pause`, git, python input) emit no prompt.
- The hook writes OSC 697 to stdout; if the script's stdout is piped or redirected (e.g. `./script.sh | tee log`), the sequence never reaches the terminal scanner.
- FAB is a placement flag only; a FAB background terminal is launched via the same shells::spec path, so a saved command still receives the Git Bash prelude.
- Clicking a FAB row starts the terminal through onStart -> L.actions.start -> startTerminal -> runtime::start -> shells::spec, exactly the same launch path as a tab terminal, so FAB placement does not change hook injection.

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

Write one JSON object to `D:\work\nyingi\code\systems\lite-commander\.devteam\talk\t-20261227-121802-63ec\requirements.json` and write nothing else, in this shape:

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
