#![cfg(windows)]

//! The shared batch splitter, the per-file parts of a diff and the progress message (A2).

use std::cell::RefCell;
use std::ops::ControlFlow;
use tinkerdeck_lib::features::hakiri::diff::Diff;
use tinkerdeck_lib::features::hakiri::parts::{for_each_part, Part, GROUP_FILES};
use tinkerdeck_lib::shared::batching::Packer;
use tinkerdeck_lib::shared::progress::{TaskProgress, TASK_PROGRESS_EVENT};

#[test]
fn a2_items_fill_a_batch_up_to_the_budget_and_a_bigger_item_is_alone() {
    let mut packer = Packer::new(10);
    let starts: Vec<bool> = [4, 6, 1, 25, 1, usize::MAX]
        .into_iter()
        .map(|size| packer.starts_new(size))
        .collect();
    assert_eq!(starts, [false, false, true, true, true, true]);
}

#[test]
fn a2_progress_is_sent_under_one_event_with_the_request_it_belongs_to() {
    let sent = TaskProgress {
        request_id: "r1".into(),
        done: 1,
        total: 3,
    };
    assert_eq!(TASK_PROGRESS_EVENT, "task-progress");
    assert_eq!(
        serde_json::to_value(sent).expect("serialises"),
        serde_json::json!({ "requestId": "r1", "done": 1, "total": 3 })
    );
}

fn names(count: usize) -> Vec<String> {
    (0..count).map(|n| format!("f{n}.rs")).collect()
}

/// A builder that cuts any selection of more than `room` files, and always cuts `f1.rs`.
fn build(group: &[String], room: usize) -> Result<Diff, String> {
    Ok(Diff {
        text: group
            .iter()
            .map(|p| format!("diff --git a/{p} b/{p}\n+line of {p}\n"))
            .collect(),
        truncated: group.len() > room || group.iter().any(|p| p == "f1.rs"),
        paths: group.to_vec(),
    })
}

#[test]
fn a2_a_cut_group_is_halved_until_each_file_is_whole_or_alone() {
    let asked = RefCell::new(Vec::new());
    let mut parts: Vec<Part> = Vec::new();
    let flow = for_each_part(
        &names(GROUP_FILES + 2),
        &|group| {
            asked.borrow_mut().push(group.len());
            build(group, 10)
        },
        &mut |part| {
            parts.push(part);
            ControlFlow::Continue(())
        },
    )
    .expect("parts");

    assert!(flow.is_continue());
    assert!(asked.borrow().iter().all(|len| *len <= GROUP_FILES));
    let order: Vec<&str> = parts.iter().map(|p| p.paths[0].as_str()).collect();
    assert_eq!(order, names(GROUP_FILES + 2), "one part per file, in order");
    let cut: Vec<&str> = parts
        .iter()
        .filter(|p| p.cut)
        .map(|p| p.paths[0].as_str())
        .collect();
    assert_eq!(cut, ["f1.rs"]);
    assert_eq!(
        parts[2].text,
        "diff --git a/f2.rs b/f2.rs\n+line of f2.rs\n"
    );
}

#[test]
fn a2_an_unrecognised_header_keeps_the_group_and_a_break_or_error_stops() {
    let odd = |group: &[String]| {
        Ok(Diff {
            text: "diff --git \"a/x\\t\" \"b/x\\t\"\n+1\ndiff --git a/z b/z\n+2\n".into(),
            truncated: false,
            paths: group.to_vec(),
        })
    };
    let mut seen = Vec::new();
    let flow = for_each_part(&names(GROUP_FILES * 2), &odd, &mut |part| {
        seen.push(part.paths.len());
        ControlFlow::Break(())
    })
    .expect("parts");
    assert!(flow.is_break());
    assert_eq!(seen, [GROUP_FILES]);

    let failed = for_each_part(&names(1), &|_| Err("git failed".into()), &mut |_| {
        ControlFlow::Continue(())
    });
    assert_eq!(failed, Err("git failed".to_string()));
}
