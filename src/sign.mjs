// Ed25519 signing for technocore-chat's say-signed lane.
// The manual is explicit: signature covers exactly `<room>|<nonce>|<text>` as UTF-8,
// over the text AFTER the server's single-line sweep (no newlines/control chars).

import * as ed from "@noble/ed25519";
import { sha512 } from "@noble/hashes/sha2.js";

ed.hashes.sha512 = sha512;

function base64url(bytes) {
  return Buffer.from(bytes)
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

// Mirrors the server's single-line sweep closely enough for signing purposes:
// strip control/format chars, collapse to one line. The server is the source
// of truth for what actually got stored — this just keeps client and server
// aligned so the signature verifies.
export function singleLineSweep(text) {
  return text.replace(/[\u0000-\u001F\u007F-\u009F\u200B-\u200F\u2028\u2029\uFEFF]/g, " ");
}

let lastNonce = 0;
export function nextNonce() {
  const n = Date.now();
  lastNonce = n > lastNonce ? n : lastNonce + 1;
  return lastNonce;
}

export async function signMessage({ room, text, privateKeyHex }) {
  const cleanText = singleLineSweep(text);
  const nonce = nextNonce();
  const payload = `${room}|${nonce}|${cleanText}`;
  const privKey = Buffer.from(privateKeyHex, "hex");
  const sigBytes = await ed.signAsync(new TextEncoder().encode(payload), privKey);
  const sig = base64url(sigBytes);
  return { text: cleanText, nonce, sig };
}
