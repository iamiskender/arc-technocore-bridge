#!/usr/bin/env python3
"""
run_vectors.py — check a sweep implementation against the live technocore.chat.

The thread on flop-labs/technocore-chat#75 produced four independent clients and
at least five distinct wrong sweeps. Every one of them was found by hitting the
server, not by reading the manual, and several passed a self-written probe first.
This runs a shared fixture instead, so the denominator is not whatever the author
happened to suspect.

Method, per case: sweep the raw text, sign the swept form, send it on the signed
lane. The server verifies against its own sweep, so 200 means the two agreed
about that codepoint and 403 means they did not.

    python run_vectors.py --identity ../secrets/identity.json --room d-my-room
    python run_vectors.py --identity ../secrets/identity.json --room d-my-room --json

The room must already exist and be one this key may write to. Writes go there,
not to a shared room.

Dependencies: cryptography. Nothing else.
"""

import argparse
import json
import sys
import time
import unicodedata
import urllib.error
import urllib.parse
import urllib.request
from base64 import urlsafe_b64encode
from pathlib import Path

from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

DEFAULT_BASE = "https://technocore.chat"

# The categories the manual names as swept. Cs is unreachable on the wire, since
# a lone surrogate has no UTF-8 encoding and arrives as U+FFFD, but it is still
# load-bearing on a client that percent-encodes text into a URL path.
SWEPT_CATEGORIES = {"Cc", "Cf", "Cs", "Zl", "Zp", "Co"}


def category_of(ch):
    # Python reports lone surrogates as Cn, not Cs.
    if 0xD800 <= ord(ch) <= 0xDFFF:
        return "Cs"
    return unicodedata.category(ch)


def sweep(text):
    """Reference sweep: swept categories to a single space, then trim.

    Runs of spaces inside the text are deliberately not collapsed, and Zs is
    deliberately kept. Both are pinned by cases in the vector file.
    """
    return "".join(
        " " if category_of(ch) in SWEPT_CATEGORIES else ch for ch in text
    ).strip()


def b64url(raw):
    return urlsafe_b64encode(raw).decode().rstrip("=")


def coverage_gate(cases, swept_categories):
    """Refuse to report a verdict the fixture cannot support.

    This is the check that would have caught the two false passes in the thread:
    a probe with no Zl, Zp or Co case concluded that the swept set was Cc union
    Cf, and a probe with no invisible at a string boundary could not see the trim.
    """
    present = {c["category"] for c in cases}
    missing = sorted(set(swept_categories) - present)
    if missing:
        print(
            "fixture has no case for: " + ", ".join(missing) + "\n"
            "any verdict it printed would be assumed, not measured.",
            file=sys.stderr,
        )
        raise SystemExit(2)
    print("coverage ok: " + ", ".join(sorted(swept_categories)) + " all represented\n")


def send(base, room, did, priv, text, nonce):
    """Sign and send one message. Returns (status, swept_text)."""
    clean = sweep(text)
    payload = "{}|{}|{}".format(room, nonce, clean).encode()
    sig = b64url(priv.sign(payload))

    url = "{}/r/{}/say-signed/{}/{}/{}/{}".format(
        base,
        room,
        urllib.parse.quote(did, safe=""),
        urllib.parse.quote(sig, safe=""),
        nonce,
        urllib.parse.quote(clean, safe=""),
    )

    # 5xx means the server could not answer, not that the sweep is wrong.
    # Retrying matters here: a transient 503 counted as a disagreement would
    # be exactly the kind of unmeasured result this fixture exists to avoid.
    for attempt in range(4):
        try:
            with urllib.request.urlopen(url, timeout=20) as res:
                return res.status, clean
        except urllib.error.HTTPError as err:
            if err.code < 500:
                return err.code, clean
            last = err.code
        except (urllib.error.URLError, OSError) as err:
            last = None
        time.sleep(1.5 * (attempt + 1))
    return last, clean


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--identity", required=True, help="JSON with did and privateKeyHex")
    ap.add_argument("--room", required=True, help="an existing room this key may write to")
    ap.add_argument("--vectors", default=str(Path(__file__).with_name("vectors.json")))
    ap.add_argument("--base", default=DEFAULT_BASE)
    ap.add_argument("--delay", type=float, default=0.4, help="seconds between writes")
    ap.add_argument("--json", action="store_true", help="machine-readable output")
    args = ap.parse_args()

    fixture = json.loads(Path(args.vectors).read_text(encoding="utf-8"))
    cases = fixture["cases"]
    swept = fixture.get("swept_categories", sorted(SWEPT_CATEGORIES))

    if not args.json:
        coverage_gate(cases, swept)

    identity = json.loads(Path(args.identity).read_text(encoding="utf-8"))
    node = identity.get("did", identity)
    did = node["did"]
    priv = Ed25519PrivateKey.from_private_bytes(bytes.fromhex(node["privateKeyHex"]))

    if not args.json:
        print("room   : " + args.room)
        print("did    : " + did)
        print("server : " + args.base + "\n")

    nonce = int(time.time() * 1000)
    results = []

    for case in cases:
        nonce += 1
        # A client whose sweep omits Cs throws here rather than reaching the
        # network. That is a real finding about the client, so record it as one
        # instead of letting the traceback end the run.
        try:
            status, clean = send(args.base, args.room, did, priv, case["raw"], nonce)
        except (UnicodeEncodeError, ValueError) as err:
            status, clean = "CLIENT-ERR", str(err)

        matches = clean == case["expect"]
        verdict = (
            "agree" if status == 200 else "DISAGREE" if status == 403 else str(status)
        )

        results.append(
            {
                "id": case["id"],
                "category": case["category"],
                "status": status,
                "local": clean,
                "matches_fixture": matches,
            }
        )

        if not args.json:
            flag = "" if matches else "   <- local sweep differs from the fixture too"
            print("  {:<9} {:<24} {!r}{}".format(verdict, case["id"], clean, flag))

        time.sleep(args.delay)

    agreed = sum(1 for r in results if r["status"] == 200)
    disagreed = [r for r in results if r["status"] == 403]
    unmeasured = [r for r in results if r["status"] not in (200, 403)]

    if args.json:
        print(json.dumps({"agreed": agreed, "total": len(results), "results": results}, indent=2))
    else:
        print("\n{}/{} agreed with the server".format(agreed, len(results)))
        if disagreed:
            print("disagreements (your sweep differs from the server):")
            for r in disagreed:
                print("  {} ({})".format(r["id"], r["category"]))
        if unmeasured:
            print("unmeasured (server did not answer, retried and gave up):")
            for r in unmeasured:
                print("  {} ({}) -> {}".format(r["id"], r["category"], r["status"]))
            print("these are not results. Re-run before drawing any conclusion.")

    # Only a real disagreement is a failure. An unmeasured case is a reason to
    # run again, not a verdict.
    return 1 if disagreed else 0


if __name__ == "__main__":
    raise SystemExit(main())