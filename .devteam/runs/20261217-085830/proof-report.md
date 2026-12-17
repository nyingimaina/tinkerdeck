# Verification report

Run `20261217-085830` · pack `tauri-desktop-app` · 8m 9s · no agent worked and nothing was changed

## Ready to ship?

**Not fully proven: some parts could not be checked, so they are not counted as passed.**

| Status | What was checked | Evidence |
| --- | --- | --- |
| Ready | The app compiles | The window was built and the Rust core compiled together into the desktop app, so the two halves fit. |
| Ready | Automated tests and checks pass | 15 of 15 checks passed. No test results were read, so the number of tests is not known. |
| Not proven | The tests run the code | No coverage report was produced, so nobody knows how much of the code the tests run. |
| Ready | Nothing was skipped | Every check that applies was run. |

_DevTeam 1.06.303_

## Checks

| Check | What happened | Time |
| --- | --- | --- |
| No secrets in code | Passed | 0.6s |
| No debugging leftovers | Passed | 0.2s |
| Screens ask the core through src/api only | Passed | 0.1s |
| The Rust core does not panic | Passed | 0.1s |
| The window has a content security policy | Passed | 0.1s |
| Permissions are small and specific | Passed | 0.1s |
| No signing keys in the project | Passed | 0.2s |
| One version number everywhere | Passed | 0.3s |
| Window: type check | Passed | 13.9s |
| Core: formatting | Passed | 1.4s |
| Window: tests, with coverage | Passed | 135.4s |
| Window: build | Passed | 35.9s |
| Core: lints (clippy, warnings are errors) | Passed | 14.8s |
| Core: tests | Passed | 272.3s |
| Core: the app compiles | Passed | 2.7s |

## Browser journeys

**Not run:** you chose not to run them for this run. A real browser was not used on this build.

## Everything was run

The check after the merge ran in full: none of the checks has a quick command for these files.

