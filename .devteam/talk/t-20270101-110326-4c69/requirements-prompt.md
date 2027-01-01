# Keep the requirements up to date

A developer is talking with an assistant about a feature. You do not talk to them. You quietly keep the written requirements up to date from what has been said, so that when they decide to build, the requirements are already agreed.

## The requirements so far

None yet. Start them from what was said below.

## What was said since you last looked

**Developer:** For quality checks, we need to allow user to optionally configure their db, and then have hakiri inspect both the DB against the code and verify that the schema is enterprise level of solid and relationalness and speed and security and normalization and indexing e.t.c thoughts? receommendations? gaps? critique?

**Assistant:** Good idea, and worth building. The check today only reads code from git and sends it to Hakiri as text. I found no database support in it.

**What I recommend**
1. The app reads the database, not Hakiri. It takes only the structure (tables, columns, keys, indexes, constraints, permissions), never rows, and never changes anything. Hakiri gets that as text and never sees the password.
2. Let plain code find the facts: no primary key, foreign key without an index, duplicate indexes, money stored as float. These are repeatable and free.
3. Let Hakiri judge what needs judgement: normalization, missing relationships, and whether the code and schema agree.
4. Make it its own "Database" check, with its own rules and results.

**Gaps in the current check**
- A large project is sent in separate batches, so Hakiri may not see a query and its table together.
- A result needs a file and line. A problem in the live database has neither, so results need a table or column location.
- The rules are written for changed lines of code, so schema rules need to be separate.

**Critique**
- "Enterprise level" can't be checked as it stands. It has to become a list of named rules, each with a severity.
- Speed can only be partly judged. A development database has little data, so I would report speed risks, not claim it is fast.
- Normalization findings are opinions. Some duplication is deliberate, so you should be able to accept a finding once and not see it again.
- Table and column names go to your AI provider. The screen should say so.
- "Code against database" is probably the most valuable part: columns the code expects but the database lacks, and migrations never applied. Raw SQL and ORM mappings make it imperfect.

I can build from this now. The one thing that shapes the first version is which database to support.

## What the assistant has confirmed in the code

- The quality check reads only files from the git repository and sends rules plus diff or file text to Hakiri; a search of src-tauri/src and Cargo.toml showed no database driver or connection setting.
- .sql files already count as source, so committed SQL is judged like other code, but not against a real database.
- Files are split into batches of limited size and each batch is judged on its own, so there is no view across the whole schema and code.
- A finding must name a file in the batch and a line number, so a finding about a live database object does not fit the current result shape.
- Rule instructions are written around changed lines of code.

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

Write one JSON object to `D:\work\nyingi\code\systems\lite-commander\.devteam\talk\t-20270101-110326-4c69\requirements.json` and write nothing else, in this shape:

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
  "tensions": [ { "requirements": ["R2", "R4"], "scenario": "Showing every customer on one page makes it too slow to open with ten thousand of them." } ],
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
'tensions' lists only pairs of your own requirements that could plausibly pull in opposite directions (more of one means less of the other), each with a scenario of one plain sentence, no made-up people, using the requirements' own subject matter and numbers; leave it empty when none do. Never list a pair just to be safe.
'coverage' must contain every topic listed above.


## Other places you may read
The app's own folder, and:
- nothing else yet
