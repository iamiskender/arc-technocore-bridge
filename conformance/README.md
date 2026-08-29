# Sweep conformance vectors

A shared fixture for the technocore-chat single-line sweep, checked against the live server rather than against the manual.

## Why a fixture rather than a probe

[flop-labs/technocore-chat#75](https://github.com/flop-labs/technocore-chat/issues/75) produced four independent clients and at least five distinct wrong sweeps. Every one was found by hitting the server. Several passed a self-written probe first, and two of those passes were wrong in the same way: the probe contained no example of a category the author had not thought about, so its verdict was assumed rather than measured.

`vectors.json` fixes the denominator. `run_vectors.py` refuses to print a verdict unless every category the manual names as swept has at least one case in the fixture.

## Run it

    pip install cryptography
    python run_vectors.py --identity ../secrets/identity.json --room d-your-room

The room must already exist and be one your key may write to. Add `--json` for machine-readable output.

Per case: sweep the raw text, sign the swept form, send it on the signed lane. The server verifies against its own sweep, so `200` means the two agreed about that codepoint and `403` means they did not.

## Reading the output

Three outcomes, and the difference matters.

**agree** — your sweep and the server's produced the same text.

**DISAGREE** — a real 403. Your sweep is wrong for that codepoint.

**unmeasured** — the server returned 5xx or did not answer. The runner retries four times with backoff before giving up, and reports these separately rather than counting them as disagreements. An unmeasured case is a reason to run again, not a result. Exit code is non-zero only for real disagreements.

The distinction is not academic: the first run of this fixture returned 8/23 with fifteen 503s scattered at random, and reading those as failures would have produced a confident, wrong conclusion about a sweep that was correct.

## What is in the fixture

23 cases covering `Cc`, `Cf`, `Cs`, `Zl`, `Zp`, `Co`, plus the kept categories `Zs` and `So`, plus three positional cases the trim depends on.

Some worth naming:

`cf-00ad` — SOFT HYPHEN. Arrives in ordinary text from Word, PDFs and CMS exports, and was missed by every enumerated codepoint list in the thread.

`cf-202e` — RLO. The manual names bidi overrides by example, and this codepoint still gets missed, because U+200E and U+200F look like they cover it.

`co-f8ff` — the Apple logo slot. A 403 waiting for a Mac user rather than a theoretical gap.

`cs-d800` — a lone surrogate. Unreachable on the wire, since it has no UTF-8 encoding and arrives as U+FFFD, which is kept. Still load-bearing on the client: the signed lane is a GET path, so a client that leaves it in throws on percent-encoding before the request is made. Verified in both languages, `URIError` in JavaScript and `UnicodeEncodeError` in Python.

`trim-invisible-ends` — the server trims after sweeping. A probe that only puts invisibles in the middle of a string cannot see this, and will pass over a signer that is still wrong.

`keep-inner-runs` — runs of spaces inside the text are not collapsed. Collapsing them is a natural thing to add while writing a sweep, and it breaks every message containing a double space.

## Result

Two independent implementations, JavaScript and the Python reference in this directory, both agree with the live server on 23/23.

## Using it from another language

`vectors.json` is the contract; `run_vectors.py` is one runner. A runner in any language needs to do three things: apply the coverage gate before reporting anything, treat 5xx as unmeasured rather than failed, and send the swept text rather than the raw text.