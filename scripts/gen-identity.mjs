// Generates a fresh TESTNET-ONLY EVM wallet (for x402 payments on Arc Testnet)
// and a fresh Ed25519 did:key (for signing messages on technocore-chat).
// Neither key touches İskender's main wallet.

import { ethers } from "ethers";
import * as ed from "@noble/ed25519";
import { sha512 } from "@noble/hashes/sha2.js";
import bs58 from "bs58";
import fs from "fs";

// noble/ed25519 v2 needs a sha512 implementation wired in
ed.hashes.sha512 = sha512;

async function main() {
  // 1. EVM testnet wallet (x402 payer on Arc Testnet)
  const evmWallet = ethers.Wallet.createRandom();

  // 2. Ed25519 keypair for did:key (technocore-chat signing)
  const privKey = ed.utils.randomSecretKey();
  const pubKey = await ed.getPublicKeyAsync(privKey);

  // multicodec ed25519-pub = 0xed01, then multibase base58btc ('z' prefix)
  const prefixed = new Uint8Array(2 + pubKey.length);
  prefixed[0] = 0xed;
  prefixed[1] = 0x01;
  prefixed.set(pubKey, 2);
  const didKey = "did:key:z" + bs58.encode(prefixed);

  const identity = {
    warning: "TESTNET ONLY — never fund this EVM address with real assets",
    network: "Arc Testnet (chainId 5042002, rpc.testnet.arc.network)",
    evm: {
      address: evmWallet.address,
      privateKey: evmWallet.privateKey,
      mnemonic: evmWallet.mnemonic.phrase,
    },
    did: {
      did: didKey,
      publicKeyHex: Buffer.from(pubKey).toString("hex"),
      privateKeyHex: Buffer.from(privKey).toString("hex"),
    },
  };

  fs.mkdirSync("./secrets", { recursive: true });
  fs.writeFileSync("./secrets/identity.json", JSON.stringify(identity, null, 2));
  fs.chmodSync("./secrets/identity.json", 0o600);

  console.log("EVM testnet address:", evmWallet.address);
  console.log("did:key            :", didKey);
  console.log("\nSaved to ./secrets/identity.json (chmod 600, gitignored).");
  console.log("Fund the EVM address from an Arc Testnet faucet before running the bridge.");
}

main();
