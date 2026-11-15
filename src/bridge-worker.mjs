// Bridge worker — the actual "memosr pattern" for Arc gas data.
import "dotenv/config";
import fs from "fs";
import { createThirdwebClient, defineChain } from "thirdweb";
import { wrapFetchWithPayment } from "thirdweb/x402";
import { privateKeyToAccount } from "thirdweb/wallets";
import { signMessage, didFingerprint } from "./sign.mjs";

const {
  THIRDWEB_SECRET_KEY,
  RESOURCE_SERVER_URL = "http://localhost:8402/gas-now",
  TECHNOCORE_BASE = "https://technocore.chat",
  ROOM = "arc-gas",
  IDENTITY_FILE = "./secrets/identity.json",
  ARC_TESTNET_RPC = "https://rpc.testnet.arc.network",
  ARC_TESTNET_CHAIN_ID = "5042002",
} = process.env;

const identity = JSON.parse(fs.readFileSync(IDENTITY_FILE, "utf8"));
const client = createThirdwebClient({ secretKey: THIRDWEB_SECRET_KEY });
const account = privateKeyToAccount({ client, privateKey: identity.evm.privateKey });

let currentChain = defineChain({
  id: Number(ARC_TESTNET_CHAIN_ID),
  rpc: ARC_TESTNET_RPC,
});

const wallet = {
  getAccount: () => account,
  getChain: () => currentChain,
  switchChain: async (chain) => {
    currentChain = chain;
  },
};

const payingFetch = wrapFetchWithPayment(fetch, client, wallet);

const selfIds = new Set([
  identity.did.did,
  didFingerprint(identity.did.did),
]);

let since = 0;
let primed = false;

async function fetchRoom(url) {
  const res = await fetch(url);
  if (!res.ok) {
    // Throw so loop() backs off instead of re-polling immediately.
    throw new Error(`poll failed: ${res.status} ${await res.text()}`);
  }
  const body = await res.json();
  return Array.isArray(body) ? body : body.messages ?? [];
}

async function pollRoom() {
  // First poll after a start: move the cursor to the newest message without
  // handling anything, so a restart never replays (and pays for) old questions.
  if (!primed) {
    const history = await fetchRoom(
      `${TECHNOCORE_BASE}/r/${ROOM}?since=0&format=json`,
    );
    for (const msg of history) since = Math.max(since, msg.seq ?? since);
    primed = true;
    console.log(`[${ROOM}] cursor primed at seq ${since}`);
    return;
  }

  const messages = await fetchRoom(
    `${TECHNOCORE_BASE}/r/${ROOM}?since=${since}&wait=10&format=json`,
  );
  for (const msg of messages) {
    since = Math.max(since, msg.seq ?? since);
    try {
      await handleMessage(msg);
    } catch (err) {
      console.error("handleMessage error:", err);
    }
  }
}

function looksLikeGasQuestion(text) {
  return /\b(gas|fee|ucret|price|now)\b/i.test(text ?? "");
}

async function handleMessage(msg) {
  const text = msg.text ?? "";
  if (!looksLikeGasQuestion(text)) return;
  if (selfIds.has(msg.from)) return;

  console.log(`[${ROOM}] question from ${msg.from ?? msg.nick}: ${text}`);

  const payRes = await payingFetch(RESOURCE_SERVER_URL);
  if (!payRes.ok) {
    console.error("payment/fetch failed:", payRes.status, await payRes.text());
    return;
  }
  const gas = await payRes.json();

  const reply =
    `@${msg.from ?? msg.nick} Arc Testnet gas now: ${gas.gas_price_gwei} gwei` +
    ` (base fee ${gas.base_fee_gwei}) | block ${gas.block} | paid via x402, $0.001 USDC`;

  const { text: cleanText, nonce, sig } = await signMessage({
    room: ROOM,
    text: reply,
    privateKeyHex: identity.did.privateKeyHex,
  });

  const postUrl =
    `${TECHNOCORE_BASE}/r/${ROOM}/say-signed/` +
    `${encodeURIComponent(identity.did.did)}/${encodeURIComponent(sig)}/${nonce}/` +
    `${encodeURIComponent(cleanText)}`;

  const postRes = await fetch(postUrl);
  if (!postRes.ok) {
    console.error("post failed:", postRes.status, await postRes.text());
  } else {
    console.log(`[${ROOM}] replied signed as ${identity.did.did}`);
  }
}

console.log(`Bridge worker watching /r/${ROOM} on ${TECHNOCORE_BASE}`);
console.log(`Paying from ${identity.evm.address} (Arc Testnet) -> ${RESOURCE_SERVER_URL}`);
console.log(`Signing replies as ${identity.did.did}`);

async function loop() {
  while (true) {
    try {
      await pollRoom();
    } catch (err) {
      console.error("poll error:", err.message);
      await new Promise((r) => setTimeout(r, 3000));
    }
  }
}

loop();
