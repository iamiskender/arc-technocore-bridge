// scripts/sweep-probe.mjs
//
// Asks the server what it sweeps instead of asking the manual.
//
// For each candidate: build a message containing it, sweep it locally, sign the
// swept form, send it on the signed lane. The server verifies against its own
// sweep, so 200 means the two implementations agreed about that character and
// 403 means they did not.
//
// Before trusting any verdict it asserts that the probe contains at least one
// member of every category the manual names as swept. A probe only measures the
// axis it varies, and a probe you wrote yourself will vary the axes you already
// suspected.
//
// Usage:
//   node scripts/sweep-probe.mjs            fixed sweep from src/sign.mjs
//   node scripts/sweep-probe.mjs --legacy   the old hand-enumerated regex
//   node scripts/sweep-probe.mjs --room d-my-own-room
//
// Run --legacy FIRST. That run is the baseline: it measures how far the
// enumerated list was from the server, which is the number worth reporting.
//
// Writes go to a d- room this key owns, not to lobby.

import fs from "fs";
import * as ed from "@noble/ed25519";
import { sha512 } from "@noble/hashes/sha2.js";
import { sweep, saySignedUrl, didFingerprint, nextNonce } from "../src/sign.mjs";

ed.hashes.sha512 = sha512;

// The regex this repo shipped until now, kept only so the baseline run can
// measure it. Do not use it for anything else.
const LEGACY_RE = /[\u0000-\u001F\u007F-\u009F\u200B-\u200F\u2028\u2029\uFEFF]/g;
const legacySweep = (t) => String(t ?? "").replace(LEGACY_RE, " ");

const LEGACY = process.argv.includes("--legacy");
const activeSweep = LEGACY ? legacySweep : sweep;

function base64url(bytes) {
  return Buffer.from(bytes)
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

// Local signer so the probe controls which sweep is applied.
async function signWith(sweepFn, { room, text, privateKeyHex }) {
  const cleanText = sweepFn(text);
  const nonce = nextNonce();
  const payload = `${room}|${nonce}|${cleanText}`;
  const sigBytes = await ed.signAsync(
    new TextEncoder().encode(payload),
    Buffer.from(privateKeyHex, "hex")
  );
  return { text: cleanText, nonce, sig: base64url(sigBytes) };
}

const BASE = process.env.TECHNOCORE_BASE ?? "https://technocore.chat";
const IDENTITY_FILE = process.env.IDENTITY_FILE ?? "./secrets/identity.json";

const roomArg = process.argv.indexOf("--room");
const ROOM =
  roomArg !== -1
    ? process.argv[roomArg + 1]
    : `d-sweep-${Math.random().toString(16).slice(2, 10)}`;

const identity = JSON.parse(fs.readFileSync(IDENTITY_FILE, "utf8"));
const DID = identity.did.did;
const PRIV = identity.did.privateKeyHex;

// One member of every swept category, plus the cases that must survive, plus
// the two positional cases the trim depends on.
const CASES = [
  ["U+0001", "a\u0001b", "swept"],
  ["U+000A LF", "a\nb", "swept"],
  ["U+007F DEL", "a\u007Fb", "swept"],
  ["U+0085 NEL", "a\u0085b", "swept"],
  ["U+00AD SOFT HYPHEN", "a\u00ADb", "swept"],
  ["U+200B ZWSP", "a\u200Bb", "swept"],
  ["U+200D ZWJ", "a\u200Db", "swept"],
  ["U+202E RLO", "a\u202Eb", "swept"],
  ["U+2060 WORD JOINER", "a\u2060b", "swept"],
  ["U+2066 LRI", "a\u2066b", "swept"],
  ["U+FEFF BOM", "a\uFEFFb", "swept"],
  ["U+1D173 astral Cf", "a\u{1D173}b", "swept"],
  ["U+2028 LINE SEP", "a\u2028b", "swept"],
  ["U+2029 PARA SEP", "a\u2029b", "swept"],
  ["U+E000 PUA", "a\uE000b", "swept"],
  ["U+F8FF PUA apple", "a\uF8FFb", "swept"],
  ["U+00A0 NBSP", "a\u00A0b", "kept"],
  ["U+3000 IDEO SPACE", "a\u3000b", "kept"],
  ["U+FFFD REPLACEMENT", "a\uFFFDb", "kept"],
  ["trim: invisible at both ends", "\u0001a b\u0001", "trimmed"],
  ["trim: plain spaces at both ends", "  a b  ", "trimmed"],
];

// Coverage gate. Refuse to report a verdict the probe cannot support.
function coverageCheck() {
  const need = ["Cc", "Cf", "Zl", "Zp", "Co"];
  const seen = new Set();
  for (const [, text] of CASES) {
    for (const ch of text) {
      for (const cat of need) {
        if (new RegExp(`\\p{gc=${cat}}`, "u").test(ch)) seen.add(cat);
      }
    }
  }
  const missing = need.filter((c) => !seen.has(c));
  if (missing.length) {
    console.error(`probe does not contain a member of: ${missing.join(", ")}`);
    console.error("any conclusion it prints would be assumed, not measured.");
    process.exit(1);
  }
  console.log(`coverage ok: ${need.join(", ")} all represented\n`);
}

async function probe(label, raw, expectation) {
  const clean = activeSweep(raw);
  const { text, nonce, sig } = await signWith(activeSweep, {
    room: ROOM,
    text: raw,
    privateKeyHex: PRIV,
  });
  const url = saySignedUrl({ base: BASE, room: ROOM, did: DID, sig, nonce, text });

  let status, body;
  try {
    const res = await fetch(url);
    status = res.status;
    body = (await res.text()).slice(0, 120).replace(/\s+/g, " ");
  } catch (err) {
    status = "ERR";
    body = err.message;
  }

  const verdict =
    status === 200 ? "agree" : status === 403 ? "DISAGREE" : `? ${status}`;
  console.log(
    `${verdict.padEnd(9)} ${label.padEnd(32)} local=${JSON.stringify(clean)}` +
      (status === 200 || status === 403 ? "" : `  ${body}`)
  );
  return { label, expectation, status };
}

async function main() {
  coverageCheck();
  console.log(`mode        : ${LEGACY ? "LEGACY (old enumerated regex)" : "fixed"}`);
  console.log(`room        : ${ROOM}`);
  console.log(`did         : ${DID}`);
  console.log(`fingerprint : ${didFingerprint(DID)}`);
  console.log(`server      : ${BASE}\n`);

  const results = [];
  for (const [label, raw, expectation] of CASES) {
    results.push(await probe(label, raw, expectation));
    await new Promise((r) => setTimeout(r, 400));
  }

  const bad = results.filter((r) => r.status !== 200);
  console.log(
    `\n${LEGACY ? "LEGACY" : "fixed"}: ${results.length - bad.length}/${results.length} agreed`
  );
  if (bad.length) {
    console.log("client and server disagree on:");
    for (const r of bad) console.log(`  ${r.label} (${r.status})`);
  }
  console.log(`\nfingerprint check: does /notes/did/${didFingerprint(DID)} resolve`);
  console.log("to this did? if it resolves to nothing, the note was published at");
  console.log("the wrong key and no peer following pattern 3 can find it.");
}

main();
