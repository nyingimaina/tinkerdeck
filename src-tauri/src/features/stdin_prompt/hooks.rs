//! Transparent shell hooks for app-launched commands (R1).
//!
//! The two preludes are fixed-size definitions prepended to the command string the app already
//! builds, never to a user's script. Each hooked input facility writes one single-line OSC 697
//! text request to stdout before delegating to the real facility, so the existing scanner, prompt
//! event, side-pane form and FAB/footer status work unchanged. A prelude failure is swallowed and
//! leaves the original command and its exit code untouched.

/// The generic prompt label used when no prompt text was supplied or only controls/whitespace was.
pub const GENERIC_PROMPT: &str = "Script is waiting for input";

/// The largest prompt text a hook emits; matches the scanner's accepted prompt length (A5).
pub const MAX_PROMPT_CHARS: usize = super::MAX_PROMPT_CHARS;

/// The PowerShell/pwsh prelude: global Read-Host and Pause wrappers.
///
/// `Read-Host` extracts `-Prompt` (or a positional prompt), emits once, then delegates to
/// `Microsoft.PowerShell.Utility\Read-Host` with every original argument unchanged. `Pause` emits
/// the generic label and sets a guard while it calls `Read-Host`, so the Pause -> Read-Host chain
/// emits exactly once. Every hook step is wrapped so a failure falls back to the original script.
pub fn powershell_prelude() -> &'static str {
    POWERSHELL_PRELUDE
}

/// The Git Bash prelude: an exported `read` function that emits only while stdin is a terminal.
///
/// `read` parses `-p` (including combined options such as `-rp`) from the original arguments,
/// emits before delegating to `builtin read` with all original arguments, and stays silent for a
/// pipeline, a redirection, a non-terminal descriptor, or a `-t 0` availability check.
pub fn git_bash_prelude() -> &'static str {
    GIT_BASH_PRELUDE
}

const POWERSHELL_PRELUDE: &str = r#"try {
  $global:__TdkInPause = $false
  function global:__TdkEmitPrompt([string]$TdkText) {
    try {
      if ([string]::IsNullOrWhiteSpace($TdkText)) { $TdkText = 'Script is waiting for input' }
      $TdkText = -join ($TdkText.ToCharArray() | Where-Object { -not [char]::IsControl($_) })
      if ([string]::IsNullOrWhiteSpace($TdkText)) { $TdkText = 'Script is waiting for input' }
      if ($TdkText.Length -gt 2000) {
        $TdkText = $TdkText.Substring(0, 2000)
        if ($TdkText.Length -gt 0 -and [char]::IsHighSurrogate($TdkText[$TdkText.Length - 1])) {
          $TdkText = $TdkText.Substring(0, $TdkText.Length - 1)
        }
      }
      $TdkJson = $TdkText.Replace('\', '\\').Replace('"', '\"')
      [Console]::Out.Write([string][char]27 + ']697;{"prompt":"' + $TdkJson + '","type":"text"}' + [char]7)
    } catch { }
  }
  function global:__TdkEmitClear {
    try {
      [Console]::Out.Write([string][char]27 + ']697;{"type":"clear"}' + [char]7)
    } catch { }
  }
  function global:Read-Host {
    try {
      if (-not $global:__TdkInPause) {
        $TdkPrompt = $null
        for ($TdkI = 0; $TdkI -lt $args.Count; $TdkI++) {
          $TdkArg = [string]$args[$TdkI]
          if ($TdkArg -ieq '-Prompt' -or $TdkArg -ieq '-Prompt:') {
            if ($TdkI + 1 -lt $args.Count) { $TdkPrompt = [string]$args[$TdkI + 1] }
            break
          }
          if ($TdkArg -like '-Prompt:*') { $TdkPrompt = $TdkArg.Substring(8); break }
          if (-not $TdkArg.StartsWith('-')) { $TdkPrompt = $TdkArg; break }
        }
        __TdkEmitPrompt $TdkPrompt
      }
    } catch { }
    try {
      Microsoft.PowerShell.Utility\Read-Host @args
    } finally {
      try {
        if (-not $global:__TdkInPause) { __TdkEmitClear }
      } catch { }
    }
  }
  function global:Pause {
    $TdkWasPaused = $global:__TdkInPause
    try {
      if (-not $TdkWasPaused) {
        $global:__TdkInPause = $true
        __TdkEmitPrompt ''
      }
    } catch { }
    try {
      $null = Read-Host 'Press Enter to continue...'
    } finally {
      try {
        if (-not $TdkWasPaused) { __TdkEmitClear }
      } catch { }
      $global:__TdkInPause = $false
    }
  }
} catch { }
"#;

const GIT_BASH_PRELUDE: &str = r#"{
__tdk_emit_prompt() {
  local LC_ALL=C
  local __tdk_text="$1" __tdk_clean __tdk_trim __tdk_out __tdk_bs __tdk_q
  local __tdk_i __tdk_c __tdk_chars
  if [ -z "$__tdk_text" ]; then __tdk_text='Script is waiting for input'; fi
  __tdk_clean=${__tdk_text//[[:cntrl:]]/}
  __tdk_trim=${__tdk_clean//[[:space:]]/}
  if [ -z "$__tdk_trim" ]; then __tdk_clean='Script is waiting for input'; fi
  printf -v __tdk_bs '\134'
  printf -v __tdk_q '\042'
  __tdk_out=""
  __tdk_chars=0
  for ((__tdk_i = 0; __tdk_i < ${#__tdk_clean}; __tdk_i++)); do
    __tdk_c="${__tdk_clean:__tdk_i:1}"
    case "$__tdk_c" in
      [$'\200'-$'\277']) ;;
      *)
        if [ "$__tdk_chars" -ge 2000 ]; then break; fi
        __tdk_chars=$((__tdk_chars + 1))
        ;;
    esac
    if [ "$__tdk_c" = "$__tdk_bs" ]; then
      __tdk_out="$__tdk_out$__tdk_bs$__tdk_bs"
    elif [ "$__tdk_c" = "$__tdk_q" ]; then
      __tdk_out="$__tdk_out$__tdk_bs$__tdk_q"
    else
      __tdk_out="$__tdk_out$__tdk_c"
    fi
  done
  printf '\033]697;{"prompt":"%s","type":"text"}\007' "$__tdk_out"
}
__tdk_emit_clear() {
  printf '\033]697;{"type":"clear"}\007'
}
read() {
  local __tdk_orig=("$@") __tdk_n=$# __tdk_i=0 __tdk_arg __tdk_rest __tdk_ch __tdk_val
  local __tdk_prompt="" __tdk_has_prompt=0 __tdk_no_wait=0 __tdk_prompted=0 __tdk_rc=0
  while [ "$__tdk_i" -lt "$__tdk_n" ]; do
    __tdk_arg="${__tdk_orig[__tdk_i]}"
    case "$__tdk_arg" in
      --) break ;;
      -?*)
        __tdk_rest="${__tdk_arg#-}"
        while [ -n "$__tdk_rest" ]; do
          __tdk_ch="${__tdk_rest:0:1}"
          __tdk_rest="${__tdk_rest:1}"
          case "$__tdk_ch" in
            p)
              if [ -n "$__tdk_rest" ]; then
                __tdk_prompt="$__tdk_rest"
                __tdk_has_prompt=1
                __tdk_rest=""
              elif [ $((__tdk_i + 1)) -lt "$__tdk_n" ]; then
                __tdk_i=$((__tdk_i + 1))
                __tdk_prompt="${__tdk_orig[__tdk_i]}"
                __tdk_has_prompt=1
              fi
              ;;
            a|d|i|n|N|t|u)
              __tdk_val=""
              if [ -n "$__tdk_rest" ]; then
                __tdk_val="$__tdk_rest"
                __tdk_rest=""
              elif [ $((__tdk_i + 1)) -lt "$__tdk_n" ]; then
                __tdk_i=$((__tdk_i + 1))
                __tdk_val="${__tdk_orig[__tdk_i]}"
              fi
              if [ "$__tdk_ch" = "t" ]; then
                case "$__tdk_val" in
                  0) __tdk_no_wait=1 ;;
                  0.*)
                    case "${__tdk_val#*.}" in
                      *[!0]*) ;;
                      *) __tdk_no_wait=1 ;;
                    esac
                    ;;
                esac
              fi
              ;;
            *) ;;
          esac
        done
        ;;
      *) break ;;
    esac
    __tdk_i=$((__tdk_i + 1))
  done
  if [ "$__tdk_no_wait" -eq 0 ] && [ -t 0 ]; then
    __tdk_prompted=1
    if [ "$__tdk_has_prompt" -eq 1 ]; then
      __tdk_emit_prompt "$__tdk_prompt"
    else
      __tdk_emit_prompt ''
    fi
  fi
  builtin read "${__tdk_orig[@]}"
  __tdk_rc=$?
  if [ "$__tdk_prompted" -eq 1 ]; then
    __tdk_emit_clear 2>/dev/null || true
  fi
  return "$__tdk_rc"
}
export -f __tdk_emit_prompt
export -f __tdk_emit_clear
export -f read
} 2>/dev/null || true
"#;
