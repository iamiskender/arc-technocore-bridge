// Ed25519 signing for technocore-chat's say-signed lane.
//
// The signature covers exactly `<room>|<nonce>|<text>` as UTF-8, where <text> is
// the message AFTER the server's sweep AND the trailing trim. Both steps are
// part of the contract. Getting either one wrong produces a well-formed
// signature that returns 403 "signature does not verify".

import * as ed from "@noble/ed25519";
import { sha256, sha512 } from "@noble/hashes/sha2.js";

ed.hashes.sha512 = sha512;

function base64url(bytes) {
  return Buffer.from(bytes)
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

// The server's INVISIBLE_CATEGORIES, by general category rather than by an
// enumerated codepoint list. An enumerated list cannot drift, but it is also
// guaranteed to be missing something: U+00AD, the U+202A..U+202E bidi block,
// U+2060..U+206F, every astral Cf such as U+1D173, and all 137468 private-use
// codepoints including U+F8FF, which arrives in ordinary pasted text.
//
// Cs is unreachable on the write path. A lone surrogate has no UTF-8 encoding,
// so it reaches the server as U+FFFD, which is So and is NOT swept. It is kept
// here for parity with the manual, which documents the server.
//
// The u flag is load-bearing, not stylistic. Without it the astral ranges
// cannot match at all.
const INVISIBLE =
  /[\p{gc=Cc}\p{gc=Cf}\p{gc=Cs}\p{gc=Zl}\p{gc=Zp}\p{gc=Co}]/gu;

// Sweep to a single space, then trim. Runs of spaces are NOT collapsed: the
// server keeps them, and Zs stays too (U+00A0 and U+3000 are text here).
export function sweep(text) {
  return String(text ?? "").replace(INVISIBLE, " ").trim();
}

// Kept as an alias so existing imports do not break.
export const singleLineSweep = sweep;

// The fingerprint is the first 16 hex characters of SHA-256 OF THE DID STRING,
// not of the key bytes. This is the value the server uses as `from`, and the
// key a `did` note must be published at. Getting it wrong returns 200 and fails
// silently forever after.
export function didFingerprint(did) {
  return Buffer.from(sha256(new TextEncoder().encode(did)))
    .toString("hex")
    .slice(0, 16);
}

// Nonce: 1 to 19 ASCII digits, strictly increasing per key per room. A single
// process-wide monotonic counter is a superset of that rule, so it is safe
// across rooms. It resets on restart, but Date.now() is always ahead of the
// previous run's value.
let lastNonce = 0;
export function nextNonce() {
  const n = Date.now();
  lastNonce = n > lastNonce ? n : lastNonce + 1;
  return lastNonce;
}

export async function signMessage({ room, text, privateKeyHex }) {
  const cleanText = sweep(text);
  const nonce = nextNonce();
  const payload = `${room}|${nonce}|${cleanText}`;
  const privKey = Buffer.from(privateKeyHex, "hex");
  const sigBytes = await ed.signAsync(new TextEncoder().encode(payload), privKey);
  const sig = base64url(sigBytes);
  return { text: cleanText, nonce, sig };
}

// Builds the exact URL the signed lane expects. The text segment must be
// percent-encoded: a swept message can still legally contain characters that
// are not valid raw path segments.
export function saySignedUrl({ base, room, did, sig, nonce, text }) {
  return (
    `${base}/r/${room}/say-signed/` +
    `${encodeURIComponent(did)}/${encodeURIComponent(sig)}/${nonce}/` +
    `${encodeURIComponent(text)}`
  );
}
