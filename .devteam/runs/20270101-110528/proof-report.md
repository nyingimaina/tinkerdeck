# Verification report

Run `20270101-110528` · pack `tauri-desktop-app` · 7m 11s · no agent worked and nothing was changed

## Ready to ship?

**Not ready: something is still broken.**

| Status | What was checked | Evidence |
| --- | --- | --- |
| Ready | The app compiles | The window was built and the Rust core compiled together into the desktop app, so the two halves fit. |
| Blocked | Automated tests and checks pass | These failed: tauri-rust-tests. |
| Not proven | The tests run the code | No coverage report was produced, so nobody knows how much of the code the tests run. |
| Ready | Nothing was skipped | Every check that applies was run. |

_DevTeam 1.07.318_

## Checks

| Check | What happened | Time |
| --- | --- | --- |
| No secrets in code | Passed | 0.4s |
| No debugging leftovers | Passed | 0.2s |
| Screens ask the core through src/api only | Passed | 0.2s |
| The Rust core does not panic | Passed | 0.2s |
| The window has a content security policy | Passed | 0.1s |
| Permissions are small and specific | Passed | 0.1s |
| No signing keys in the project | Passed | 0.2s |
| One version number everywhere | Passed | 0.3s |
| Window: type check | Passed | 26.2s |
| Core: formatting | Passed | 2s |
| Window: tests, with coverage | Passed | 191.5s |
| Window: build | Passed | 50.4s |
| Core: lints (clippy, warnings are errors) | Passed | 22.2s |
| Core: tests | FAILED | 119.8s |
| Core: the app compiles | Passed | 2.9s |

### Core: tests: failed

```
Failed twice in a row, so this is not a one-off.
…
test a2_a_cut_group_is_halved_until_each_file_is_whole_or_alone ... ok

test result: ok. 4 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.00s


running 31 tests
test a1_a_page_requested_popup_or_download_is_refused ... ok
test a3_a_title_report_needs_the_exact_hmac ... ok
test a3_a_redirect_chain_leaves_one_entry_at_the_final_address ... ok
test a3_a_title_without_a_valid_mac_is_ignored ... ok
test a3_an_app_command_from_a_browser_child_webview_is_refused ... ok
test a2_forgetting_a_workspace_destroys_its_live_page_and_drops_its_record ... ok
test a3_a_valid_mac_cannot_move_the_address_bar_to_another_origin ... ok
test a3_a_load_time_report_after_back_keeps_the_forward_entry ... ok
test a3_an_in_page_navigation_reported_with_a_valid_mac_updates_the_address_and_history ... ok
test a5_enabling_unstable_adds_no_new_crate_or_plugin ... ok
test a3_the_initial_blank_report_does_not_become_a_history_entry ... ok
test a5_the_application_version_is_not_bumped ... FAILED
test a5_the_child_webview_builder_feature_is_enabled ... ok
test a3_the_load_time_report_of_the_current_page_is_not_a_new_history_entry ... ok
test a5_the_capabilities_are_narrowed_not_widened ... ok
test a3_the_navigation_script_has_no_ipc_and_reports_only_through_the_title ... ok
test a5_the_csp_is_unchanged ... ok
test a_browsers_history_list_is_capped ... ok
test a5_updating_the_build_feature_adds_no_capability_file ... ok
test a_new_navigation_after_back_drops_the_forward_entries ... ok
test bounds_must_be_finite_and_are_clamped_to_the_window ... ok
test offload_destroys_the_page_but_keeps_the_address_and_history ... ok
test only_web_addresses_are_accepted ... ok
test over_long_ids_and_addresses_are_refused ... ok
test r7_a2_a_browser_child_webview_is_labelled_and_refused_while_main_still_reaches_commands ... ok
test r7_the_browser_is_a_native_child_webview_built_with_unstable_not_an_iframe ... ok
test the_neutral_start_address_is_not_a_history_entry ... ok
test sec1_r5_the_injected_reporter_coalesces_a_pushstate_loop_to_one_report_per_frame ... ok
test two_workspaces_keep_their_own_pages ... ok
test the_store_evicts_the_least_recently_used_record_but_never_a_live_one ... ok
test sec1_r5_a_tight_alternating_pushstate_loop_does_not_emit_one_event_per_call ... ok

failures:

---- a5_the_application_version_is_not_bumped stdout ----

thread 'a5_the_application_version_is_not_bumped' …(truncated)
```

## Browser journeys

**Not run:** you chose not to run them for this run. A real browser was not used on this build.

## Everything was run

The check after the merge ran in full: .devteam/config.json changed, and every part of the app depends on it.

