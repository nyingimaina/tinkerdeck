//! Opt-in stdin prompt scanner (R10, R11, R12, R13, A1, A2, A5).
//!
//! A program asks for line input by printing one OSC 697 sequence on its output:
//! `ESC ] 697 ; <JSON> BEL` or `ESC ] 697 ; <JSON> ESC \`. The scanner watches every live
//! output chunk once, keeps at most [`MAX_PAYLOAD_BYTES`] of a candidate payload, validates
//! the JSON strictly and returns the accepted requests. It never modifies, drops or reorders
//! output bytes; the runtime still pushes the untouched chunk onto its output bus.

pub mod hooks;

use serde::{Deserialize, Serialize};

/// The largest OSC 697 payload accepted, in bytes (A5).
pub const MAX_PAYLOAD_BYTES: usize = 16 * 1024;
/// The largest prompt text accepted, in characters (A5).
pub const MAX_PROMPT_CHARS: usize = 2000;
/// The most select options accepted (A5).
pub const MAX_OPTIONS: usize = 100;
/// The largest select option accepted, in characters (A5).
pub const MAX_OPTION_CHARS: usize = 200;

const OSC_IDENTIFIER: &[u8] = b"697";
const ESC: u8 = 0x1b;
const BEL: u8 = 0x07;
const RIGHT_BRACKET: u8 = b']';
const SEMICOLON: u8 = b';';
const BACKSLASH: u8 = b'\\';

/// The answer control an opted-in prompt declares (R12, A1).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum PromptInputType {
    Text,
    Number,
    Date,
    Select,
    /// A hook's matching declaration that the input wait ended and the pending prompt can close.
    Clear,
}

/// One validated opt-in request (A1).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PromptRequest {
    pub prompt: String,
    pub input_type: PromptInputType,
    pub options: Vec<String>,
}

/// The event the core sends to the main webview for one validated request (A2, A6).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PromptEvent {
    pub terminal_id: String,
    pub workspace_id: String,
    pub prompt: String,
    pub input_type: PromptInputType,
    pub options: Vec<String>,
}

impl PromptEvent {
    pub fn from_request(terminal_id: &str, workspace_id: &str, request: PromptRequest) -> Self {
        PromptEvent {
            terminal_id: terminal_id.to_string(),
            workspace_id: workspace_id.to_string(),
            prompt: request.prompt,
            input_type: request.input_type,
            options: request.options,
        }
    }

    /// True for the hook's end-of-wait declaration that closes the pending form and status.
    pub fn is_clear(&self) -> bool {
        matches!(self.input_type, PromptInputType::Clear)
    }
}

#[derive(Deserialize)]
struct RawRequest {
    prompt: Option<String>,
    #[serde(rename = "type")]
    input_type: Option<String>,
    options: Option<serde_json::Value>,
}

fn parse_request(payload: &[u8]) -> Option<PromptRequest> {
    if payload.len() > MAX_PAYLOAD_BYTES {
        return None;
    }
    let text = std::str::from_utf8(payload).ok()?;
    let raw: RawRequest = serde_json::from_str(text).ok()?;
    let kind = raw.input_type.as_deref();
    if kind == Some("clear") {
        let has_prompt = raw
            .prompt
            .as_deref()
            .is_some_and(|value| !value.trim().is_empty());
        if has_prompt || raw.options.is_some() {
            return None;
        }
        return Some(PromptRequest {
            prompt: String::new(),
            input_type: PromptInputType::Clear,
            options: Vec::new(),
        });
    }
    let prompt = raw
        .prompt
        .filter(|value| !value.trim().is_empty() && value.chars().count() <= MAX_PROMPT_CHARS)?;
    let input_type = match kind {
        Some("text") => PromptInputType::Text,
        Some("number") => PromptInputType::Number,
        Some("date") => PromptInputType::Date,
        Some("select") => PromptInputType::Select,
        _ => return None,
    };
    let options = if matches!(input_type, PromptInputType::Select) {
        let values = raw.options.as_ref()?.as_array()?;
        if values.is_empty() || values.len() > MAX_OPTIONS {
            return None;
        }
        let mut options = Vec::with_capacity(values.len());
        for value in values {
            let option = value.as_str()?;
            if option.chars().count() > MAX_OPTION_CHARS {
                return None;
            }
            options.push(option.to_string());
        }
        options
    } else {
        Vec::new()
    };
    Some(PromptRequest {
        prompt,
        input_type,
        options,
    })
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

/// Incremental scanner for OSC 697 declarations (R10, R12, A1, A2, A5).
///
/// Feed each live output chunk exactly once; the returned requests are in output order.
pub struct Scanner {
    state: State,
    ident_len: usize,
    ident_match: bool,
    payload: Vec<u8>,
    overflow: bool,
}

impl Default for Scanner {
    fn default() -> Self {
        Self::new()
    }
}

impl Scanner {
    pub fn new() -> Self {
        Scanner {
            state: State::Ground,
            ident_len: 0,
            ident_match: false,
            payload: Vec::new(),
            overflow: false,
        }
    }

    /// Scan one chunk of live output. Never alters the chunk and allocates nothing while no
    /// OSC 697 candidate is being captured.
    pub fn feed(&mut self, chunk: &[u8]) -> Vec<PromptRequest> {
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
                        self.ident_len = 0;
                        self.ident_match = true;
                    } else if b != ESC {
                        self.state = State::Ground;
                    }
                }
                State::OscIdent => {
                    if b.is_ascii_digit() {
                        if self.ident_len < OSC_IDENTIFIER.len() {
                            if b != OSC_IDENTIFIER[self.ident_len] {
                                self.ident_match = false;
                            }
                        } else {
                            self.ident_match = false;
                        }
                        self.ident_len += 1;
                        if self.ident_len > 8 {
                            self.state = State::OscSkip;
                        }
                    } else if b == SEMICOLON {
                        if self.ident_match && self.ident_len == OSC_IDENTIFIER.len() {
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
                        if let Some(request) = self.finish_payload() {
                            found.push(request);
                        }
                    } else if b == ESC {
                        self.state = State::PayloadEscape;
                    } else {
                        self.append_payload(b);
                    }
                }
                State::PayloadEscape => {
                    if b == BACKSLASH {
                        if let Some(request) = self.finish_payload() {
                            found.push(request);
                        }
                    } else if b == RIGHT_BRACKET {
                        self.discard_payload();
                        self.state = State::OscIdent;
                        self.ident_len = 0;
                        self.ident_match = true;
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
        if self.payload.len() >= MAX_PAYLOAD_BYTES {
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

    fn finish_payload(&mut self) -> Option<PromptRequest> {
        self.state = State::Ground;
        let overflow = self.overflow;
        self.overflow = false;
        let request = if overflow {
            None
        } else {
            parse_request(&self.payload)
        };
        self.payload.clear();
        request
    }
}
