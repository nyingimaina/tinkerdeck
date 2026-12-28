//! Incremental OSC 133/633 shell-integration mark scanner and the per-Console command clock
//! (R2, A1).
//!
//! The PTY reader receives arbitrary byte chunks, so a mark can arrive split across chunks or an
//! unterminated sequence can be forged. The scanner is a bounded state machine: it keeps at most
//! [`MAX_OSC_PAYLOAD_BYTES`] of a candidate payload, drops oversized payloads, and never modifies
//! the output bytes the window receives. Each accepted mark becomes a typed [`OscMark`].
//!
//! [`ConsoleFinishTracker`] turns those marks into the finish report: a start mark starts a
//! monotonic clock, a finish mark stops it, and only a command that ran at least the core's
//! [`LONG_TASK`](super::LONG_TASK) threshold yields a report. The start is consumed either way, so
//! one run can notify at most once.

use super::is_long;
use std::time::{Duration, Instant};

/// The largest OSC 133/633 payload accepted, in bytes. Marks are tiny; anything longer is dropped
/// without buffering more.
pub const MAX_OSC_PAYLOAD_BYTES: usize = 256;

const ESC: u8 = 0x1b;
const BEL: u8 = 0x07;
const RIGHT_BRACKET: u8 = b']';
const SEMICOLON: u8 = b';';
const BACKSLASH: u8 = b'\\';

const MARK_133: u32 = 133;
const MARK_633: u32 = 633;

/// One shell-integration mark that matters for finish notifications.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum OscMark {
    /// `B` or `C`: a command started; the Console command clock begins.
    CommandStart,
    /// `D`: a command finished; the optional exit code is whatever the shell supplied.
    CommandFinished { exit_code: Option<i32> },
}

/// The result of a long Console command that finished naturally.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct CommandFinish {
    pub duration: Duration,
    pub exit_code: Option<i32>,
}

fn parse_mark(payload: &[u8]) -> Option<OscMark> {
    if payload.len() > MAX_OSC_PAYLOAD_BYTES {
        return None;
    }
    let text = std::str::from_utf8(payload).ok()?;
    let mut parts = text.split(';');
    match parts.next()? {
        "B" | "C" => Some(OscMark::CommandStart),
        "D" => {
            let exit_code = parts.next().and_then(|raw| {
                let trimmed = raw.trim();
                if trimmed.is_empty() {
                    None
                } else {
                    trimmed.parse::<i32>().ok()
                }
            });
            Some(OscMark::CommandFinished { exit_code })
        }
        _ => None,
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum State {
    Ground,
    Escape,
    OscIdent,
    OscSkip,
    SkipEscape,
    Payload,
    PayloadEscape,
}

/// Bounded incremental scanner for OSC 133 and OSC 633 marks (R2, A1).
///
/// Feed each live output chunk exactly once; the returned marks are in output order.
pub struct OscMarkScanner {
    state: State,
    ident: u32,
    ident_len: usize,
    payload: Vec<u8>,
    overflow: bool,
}

impl Default for OscMarkScanner {
    fn default() -> Self {
        Self::new()
    }
}

impl OscMarkScanner {
    pub fn new() -> Self {
        OscMarkScanner {
            state: State::Ground,
            ident: 0,
            ident_len: 0,
            payload: Vec::new(),
            overflow: false,
        }
    }

    /// Scan one chunk of live output. Never alters the chunk and allocates nothing while no
    /// shell-integration candidate is being captured.
    pub fn feed(&mut self, chunk: &[u8]) -> Vec<OscMark> {
        let mut found = Vec::new();
        let mut i = 0;
        while i < chunk.len() {
            if self.state == State::Ground {
                match chunk[i..].iter().position(|&b| b == ESC) {
                    Some(offset) => {
                        i += offset + 1;
                        self.state = State::Escape;
                    }
                    None => break,
                }
                continue;
            }
            let b = chunk[i];
            i += 1;
            match self.state {
                State::Ground => {}
                State::Escape => {
                    if b == RIGHT_BRACKET {
                        self.state = State::OscIdent;
                        self.ident = 0;
                        self.ident_len = 0;
                    } else if b != ESC {
                        self.state = State::Ground;
                    }
                }
                State::OscIdent => {
                    if b.is_ascii_digit() {
                        if self.ident_len < 3 {
                            self.ident = self.ident * 10 + u32::from(b - b'0');
                            self.ident_len += 1;
                        } else {
                            self.state = State::OscSkip;
                        }
                    } else if b == SEMICOLON {
                        if self.ident_len == 3 && (self.ident == MARK_133 || self.ident == MARK_633)
                        {
                            self.payload.clear();
                            self.overflow = false;
                            self.state = State::Payload;
                        } else {
                            self.state = State::OscSkip;
                        }
                    } else if b == BEL {
                        self.state = State::Ground;
                    } else if b == ESC {
                        self.state = State::Escape;
                    } else {
                        self.state = State::OscSkip;
                    }
                }
                State::OscSkip => {
                    if b == BEL {
                        self.state = State::Ground;
                    } else if b == ESC {
                        self.state = State::SkipEscape;
                    }
                }
                State::SkipEscape => {
                    if b == BACKSLASH || b == BEL {
                        self.state = State::Ground;
                    } else if b != ESC {
                        self.state = State::OscSkip;
                    }
                }
                State::Payload => {
                    if b == BEL {
                        if let Some(mark) = self.finish_payload() {
                            found.push(mark);
                        }
                    } else if b == ESC {
                        self.state = State::PayloadEscape;
                    } else {
                        self.append_payload(b);
                    }
                }
                State::PayloadEscape => {
                    if b == BACKSLASH {
                        if let Some(mark) = self.finish_payload() {
                            found.push(mark);
                        }
                    } else if b == RIGHT_BRACKET {
                        self.discard_payload();
                        self.state = State::OscIdent;
                        self.ident = 0;
                        self.ident_len = 0;
                    } else if b == ESC {
                        self.discard_payload();
                        self.state = State::Escape;
                    } else {
                        self.discard_payload();
                        self.state = State::Ground;
                    }
                }
            }
        }
        found
    }

    fn append_payload(&mut self, b: u8) {
        if self.overflow {
            return;
        }
        if self.payload.len() >= MAX_OSC_PAYLOAD_BYTES {
            self.overflow = true;
            self.payload.clear();
            return;
        }
        self.payload.push(b);
    }

    fn discard_payload(&mut self) {
        self.overflow = false;
        self.payload.clear();
    }

    fn finish_payload(&mut self) -> Option<OscMark> {
        self.state = State::Ground;
        let overflow = self.overflow;
        self.overflow = false;
        let mark = if overflow {
            None
        } else {
            parse_mark(&self.payload)
        };
        self.payload.clear();
        mark
    }
}

/// The per-Console command clock (R2, A1).
///
/// A `B` or `C` mark starts the clock on a monotonic `Instant`; a `D` mark stops it and consumes
/// the start. The start is also cleared by a user stop, a finished run, or a
/// Starting/Stopping/FailedToStart state, so a later event is never timed from a stale start.
pub struct ConsoleFinishTracker {
    start: Option<Instant>,
}

impl Default for ConsoleFinishTracker {
    fn default() -> Self {
        Self::new()
    }
}

impl ConsoleFinishTracker {
    pub fn new() -> Self {
        ConsoleFinishTracker { start: None }
    }

    /// Apply one parsed mark at monotonic time `at`. Returns the finish only when the command
    /// ran at least the core's long-task threshold; the start is consumed either way.
    pub fn observe(&mut self, mark: OscMark, at: Instant) -> Option<CommandFinish> {
        match mark {
            OscMark::CommandStart => {
                if self.start.is_none() {
                    self.start = Some(at);
                }
                None
            }
            OscMark::CommandFinished { exit_code } => {
                let start = self.start.take()?;
                let duration = at.saturating_duration_since(start);
                if is_long(duration) {
                    Some(CommandFinish {
                        duration,
                        exit_code,
                    })
                } else {
                    None
                }
            }
        }
    }

    /// Forget the recorded start: a user stop or a Starting/Stopping/FailedToStart state never
    /// notifies and a later finish must be timed from a new start.
    pub fn clear(&mut self) {
        self.start = None;
    }

    pub fn is_running(&self) -> bool {
        self.start.is_some()
    }
}
