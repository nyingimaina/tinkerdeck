//! The navigation reporter injected into each child webview (A3).
//!
//! An untrusted page must never be able to call the app, so the script has no Tauri IPC surface at
//! all. It wraps `history.pushState`/`replaceState` and the `popstate`/`hashchange` events and
//! reports each in-page navigation only by rewriting `document.title` with a keyed MAC of the real
//! address. The signing key is generated in Rust, lives only in the script's closure and is never
//! written anywhere the page can read, so a page cannot forge a report: a title without a MAC that
//! matches its address under this session's key is ignored. The core also only accepts a report
//! whose origin matches the page the native adapter itself is on, so a page cannot make the address
//! bar name a different site (SEC-3). An initialization script runs in every frame on Windows, so
//! the script returns immediately unless it is the top-level document, keeping subframes from
//! reporting at all.

/// The character separating the MAC from the reported address in the document title.
pub const NONCE_SEPARATOR: char = '\u{1f}';

/// The length of the lowercase hex HMAC-SHA-256 written before the separator.
const REPORT_MAC_LEN: usize = 64;

const TEMPLATE: &str = r#"(function () {
  if (window.top !== window) { return; }
  var key = "__KEY__";
  var sep = "\u001f";
  var last = null;

  function rotr(x, n) { return (x >>> n) | (x << (32 - n)); }

  function utf8(str) {
    var out = [];
    for (var i = 0; i < str.length; i++) {
      var c = str.charCodeAt(i);
      if (c < 0x80) {
        out.push(c);
      } else if (c < 0x800) {
        out.push(0xc0 | (c >> 6), 0x80 | (c & 0x3f));
      } else if (c >= 0xd800 && c <= 0xdbff && i + 1 < str.length) {
        var d = str.charCodeAt(i + 1);
        if (d >= 0xdc00 && d <= 0xdfff) {
          i++;
          var cp = 0x10000 + ((c - 0xd800) << 10) + (d - 0xdc00);
          out.push(0xf0 | (cp >> 18), 0x80 | ((cp >> 12) & 0x3f), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
        } else {
          out.push(0xef, 0xbf, 0xbd);
        }
      } else if (c >= 0xd800 && c <= 0xdfff) {
        out.push(0xef, 0xbf, 0xbd);
      } else {
        out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
      }
    }
    return new Uint8Array(out);
  }

  function sha256(bytes) {
    var K = [
      0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
      0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
      0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
      0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
      0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
      0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
      0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
      0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
    ];
    var H = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
    var l = bytes.length;
    var bitHi = Math.floor(l / 0x20000000);
    var bitLo = (l * 8) >>> 0;
    var total = ((l + 9 + 63) >> 6) << 6;
    var msg = new Uint8Array(total);
    msg.set(bytes);
    msg[l] = 0x80;
    msg[total - 8] = (bitHi >>> 24) & 0xff;
    msg[total - 7] = (bitHi >>> 16) & 0xff;
    msg[total - 6] = (bitHi >>> 8) & 0xff;
    msg[total - 5] = bitHi & 0xff;
    msg[total - 4] = (bitLo >>> 24) & 0xff;
    msg[total - 3] = (bitLo >>> 16) & 0xff;
    msg[total - 2] = (bitLo >>> 8) & 0xff;
    msg[total - 1] = bitLo & 0xff;
    var w = new Uint32Array(64);
    for (var off = 0; off < total; off += 64) {
      for (var t = 0; t < 16; t++) {
        var j = off + t * 4;
        w[t] = (msg[j] << 24) | (msg[j + 1] << 16) | (msg[j + 2] << 8) | msg[j + 3];
      }
      for (t = 16; t < 64; t++) {
        var x = w[t - 15];
        var y = w[t - 2];
        var s0 = rotr(x, 7) ^ rotr(x, 18) ^ (x >>> 3);
        var s1 = rotr(y, 17) ^ rotr(y, 19) ^ (y >>> 10);
        w[t] = (w[t - 16] + s0 + w[t - 7] + s1) | 0;
      }
      var a = H[0], b = H[1], c = H[2], d = H[3], e = H[4], f = H[5], g = H[6], h = H[7];
      for (t = 0; t < 64; t++) {
        var S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
        var ch = (e & f) ^ (~e & g);
        var t1 = (h + S1 + ch + K[t] + w[t]) | 0;
        var S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
        var maj = (a & b) ^ (a & c) ^ (b & c);
        var t2 = (S0 + maj) | 0;
        h = g; g = f; f = e; e = (d + t1) | 0;
        d = c; c = b; b = a; a = (t1 + t2) | 0;
      }
      H[0] = (H[0] + a) | 0; H[1] = (H[1] + b) | 0; H[2] = (H[2] + c) | 0; H[3] = (H[3] + d) | 0;
      H[4] = (H[4] + e) | 0; H[5] = (H[5] + f) | 0; H[6] = (H[6] + g) | 0; H[7] = (H[7] + h) | 0;
    }
    var out = new Uint8Array(32);
    for (var k = 0; k < 8; k++) {
      out[k * 4] = (H[k] >>> 24) & 0xff;
      out[k * 4 + 1] = (H[k] >>> 16) & 0xff;
      out[k * 4 + 2] = (H[k] >>> 8) & 0xff;
      out[k * 4 + 3] = H[k] & 0xff;
    }
    return out;
  }

  function concat(a, b) {
    var out = new Uint8Array(a.length + b.length);
    out.set(a, 0);
    out.set(b, a.length);
    return out;
  }

  function hmac(bytes) {
    var k = utf8(key);
    if (k.length > 64) { k = sha256(k); }
    var ipad = new Uint8Array(64);
    var opad = new Uint8Array(64);
    for (var i = 0; i < 64; i++) {
      var v = i < k.length ? k[i] : 0;
      ipad[i] = v ^ 0x36;
      opad[i] = v ^ 0x5c;
    }
    return sha256(concat(opad, sha256(concat(ipad, bytes))));
  }

  function hex(bytes) {
    var s = "";
    for (var i = 0; i < bytes.length; i++) {
      s += (bytes[i] < 16 ? "0" : "") + bytes[i].toString(16);
    }
    return s;
  }

  function report() {
    try {
      var url = location.href;
      if (url === last) { return; }
      last = url;
      document.title = hex(hmac(utf8(url))) + sep + url;
    } catch (e) {}
  }
  // Coalesce reports to at most one per animation frame, always for the newest address (SEC-1).
  // A tight history.pushState/ replaceState loop otherwise writes a fresh signed title on every
  // call and floods the trusted window with one event per call; here a whole burst becomes a single
  // report on the next frame.
  var scheduled = false;
  function flush() {
    scheduled = false;
    report();
  }
  function schedule() {
    if (scheduled) { return; }
    scheduled = true;
    try {
      if (typeof requestAnimationFrame === "function") {
        requestAnimationFrame(flush);
      } else {
        setTimeout(flush, 16);
      }
    } catch (e) {
      scheduled = false;
    }
  }
  function wrap(original) {
    if (typeof original !== "function") { return original; }
    return function () {
      var result = original.apply(this, arguments);
      try { schedule(); } catch (e) {}
      return result;
    };
  }
  try {
    history.pushState = wrap(history.pushState);
    history.replaceState = wrap(history.replaceState);
    window.addEventListener("popstate", schedule);
    window.addEventListener("hashchange", schedule);
    report();
  } catch (e) {}
})();"#;

/// Build the initialization script for one session. The signing key is the only value embedded.
pub fn navigation_script(key: &str) -> String {
    TEMPLATE.replace("__KEY__", &escape_js(key))
}

/// The signed title a script would write for `url` under `key` (A3).
///
/// This mirrors the injected script's HMAC-SHA-256 exactly; tests use it to stand in for the page.
pub fn sign_report(key: &str, url: &str) -> String {
    format!(
        "{}{NONCE_SEPARATOR}{url}",
        hex(&hmac_sha256(key.as_bytes(), url.as_bytes()))
    )
}

/// Read an address out of a document title, but only when it carries a MAC that this session's key
/// proves was written for that exact address (A3).
///
/// A page's own title, a subframe's title and any forged title without a valid MAC return `None`
/// and are therefore ignored.
pub fn parse_title_report(key: &str, title: &str) -> Option<String> {
    let (mac_hex, url) = title.split_once(NONCE_SEPARATOR)?;
    if mac_hex.len() != REPORT_MAC_LEN || url.is_empty() {
        return None;
    }
    let provided = decode_hex(mac_hex)?;
    let expected = hmac_sha256(key.as_bytes(), url.as_bytes());
    if !constant_time_eq(&provided, &expected) {
        return None;
    }
    Some(url.to_string())
}

fn hmac_sha256(key: &[u8], message: &[u8]) -> [u8; 32] {
    use sha2::{Digest, Sha256};

    let mut block = [0u8; 64];
    if key.len() > 64 {
        let mut hasher = Sha256::new();
        hasher.update(key);
        let digest = hasher.finalize();
        block[..digest.len()].copy_from_slice(&digest);
    } else {
        block[..key.len()].copy_from_slice(key);
    }
    let mut inner_pad = [0x36u8; 64];
    let mut outer_pad = [0x5cu8; 64];
    for i in 0..64 {
        inner_pad[i] ^= block[i];
        outer_pad[i] ^= block[i];
    }
    let mut inner = Sha256::new();
    inner.update(inner_pad);
    inner.update(message);
    let inner_digest = inner.finalize();
    let mut outer = Sha256::new();
    outer.update(outer_pad);
    outer.update(inner_digest);
    let digest = outer.finalize();
    let mut result = [0u8; 32];
    result.copy_from_slice(&digest);
    result
}

fn hex(bytes: &[u8]) -> String {
    let mut out = String::with_capacity(bytes.len() * 2);
    for byte in bytes {
        out.push_str(&format!("{byte:02x}"));
    }
    out
}

fn decode_hex(text: &str) -> Option<[u8; 32]> {
    let bytes = text.as_bytes();
    if bytes.len() != 64 {
        return None;
    }
    let mut out = [0u8; 32];
    for (i, chunk) in bytes.as_chunks::<2>().0.iter().enumerate() {
        let high = hex_value(chunk[0])?;
        let low = hex_value(chunk[1])?;
        out[i] = (high << 4) | low;
    }
    Some(out)
}

fn hex_value(byte: u8) -> Option<u8> {
    match byte {
        b'0'..=b'9' => Some(byte - b'0'),
        b'a'..=b'f' => Some(byte - b'a' + 10),
        b'A'..=b'F' => Some(byte - b'A' + 10),
        _ => None,
    }
}

fn constant_time_eq(a: &[u8; 32], b: &[u8; 32]) -> bool {
    let mut diff = 0u8;
    for i in 0..32 {
        diff |= a[i] ^ b[i];
    }
    diff == 0
}

fn escape_js(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for c in text.chars() {
        match c {
            '\\' => out.push_str("\\\\"),
            '"' => out.push_str("\\\""),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\u{2028}' => out.push_str("\\u2028"),
            '\u{2029}' => out.push_str("\\u2029"),
            '<' => out.push_str("\\u003c"),
            other => out.push(other),
        }
    }
    out
}
