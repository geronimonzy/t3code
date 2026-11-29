// @effect-diagnostics nodeBuiltinImport:off - Both bridge endpoints run on Node and require a constant-time HMAC comparison.
import * as NodeCrypto from "node:crypto";

export const browserNonce = () => NodeCrypto.randomBytes(32).toString("hex");
export const validBrowserNonce = (nonce: string) => /^[a-f0-9]{64}$/.test(nonce);

export const browserProof = (
  key: string,
  side: "server" | "desktop" | "accepted",
  client: string,
  server: string,
  endpoint: string,
) =>
  NodeCrypto.createHmac("sha256", key)
    .update(`t3-browser-v1:${side}:${endpoint}:${client}:${server}`)
    .digest("hex");

export const matchesBrowserProof = (expected: string, received: string) =>
  validBrowserNonce(received) &&
  NodeCrypto.timingSafeEqual(Buffer.from(expected), Buffer.from(received));
