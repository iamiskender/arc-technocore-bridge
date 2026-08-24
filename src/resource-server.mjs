// Resource server: sells Arc Testnet gas data behind x402.
// Mirrors memosr's base-gas pattern, but for Arc Network instead of Base.
//
// Uses thirdweb's x402 server SDK because thirdweb is (as of this writing) the
// facilitator with confirmed Arc Testnet support — see portal.thirdweb.com/x402.
// You need a free thirdweb secret key: https://thirdweb.com/dashboard -> Settings -> API Keys

import "dotenv/config";
import express from "express";
import { createThirdwebClient, defineChain } from "thirdweb";
import { settlePayment, facilitator } from "thirdweb/x402";
import { ethers } from "ethers";

const {
  THIRDWEB_SECRET_KEY,
  SELLER_WALLET_ADDRESS,
  ARC_TESTNET_RPC = "https://rpc.testnet.arc.network",
  ARC_TESTNET_CHAIN_ID = "5042002",
  PRICE_USDC = "0.001",
  PORT = 8402,
} = process.env;

if (!THIRDWEB_SECRET_KEY || !SELLER_WALLET_ADDRESS) {
  console.error("Missing THIRDWEB_SECRET_KEY or SELLER_WALLET_ADDRESS in .env — see .env.example");
  process.exit(1);
}

const client = createThirdwebClient({ secretKey: THIRDWEB_SECRET_KEY });
const provider = new ethers.JsonRpcProvider(ARC_TESTNET_RPC);

const arcTestnet = defineChain({
  id: Number(ARC_TESTNET_CHAIN_ID),
  rpc: ARC_TESTNET_RPC,
});

const thirdwebFacilitator = facilitator({
  client,
  serverWalletAddress: SELLER_WALLET_ADDRESS,
});

const app = express();

app.get("/gas-now", async (req, res) => {
  const paymentData =
    req.headers["payment-signature"] || req.headers["x-payment"];

  const result = await settlePayment({
    resourceUrl: `${req.protocol}://${req.get("host")}${req.originalUrl}`,
    method: "GET",
    paymentData,
    payTo: SELLER_WALLET_ADDRESS,
    network: arcTestnet,
    price: `$${PRICE_USDC}`,
    routeConfig: {
      description: "Arc Testnet gas price snapshot",
    },
    facilitator: thirdwebFacilitator,
  });

  if (result.status !== 200) {
    res.status(result.status);
    if (result.responseHeaders) {
      for (const [k, v] of Object.entries(result.responseHeaders)) res.set(k, v);
    }
    return res.json(result.responseBody ?? { error: "payment required" });
  }

  try {
    const feeData = await provider.getFeeData();
    const block = await provider.getBlock("latest");
    const gasPriceGwei = feeData.gasPrice ? Number(feeData.gasPrice) / 1e9 : null;

    res.json({
      network: "Arc Testnet",
      chainId: Number(ARC_TESTNET_CHAIN_ID),
      gas_price_gwei: gasPriceGwei,
      base_fee_gwei: feeData.maxFeePerGas ? Number(feeData.maxFeePerGas) / 1e9 : null,
      block: block?.number ?? null,
      note: "native gas token on Arc is USDC (18 decimals)",
      ts: new Date().toISOString(),
    });
  } catch (err) {
    console.error("RPC error:", err.message);
    res.status(502).json({ error: "failed to read Arc Testnet gas data" });
  }
});

app.listen(PORT, () => {
  console.log(`Resource server listening on :${PORT} — GET /gas-now ($${PRICE_USDC} USDC, Arc Testnet)`);
});
