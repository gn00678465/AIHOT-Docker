import assert from "node:assert/strict";
import Fastify from "fastify";
import { generateKeyPair, exportJWK, SignJWT } from "jose";

const issuer = "https://test.cloudflareaccess.com";
process.env.CF_ACCESS_TEAM_DOMAIN = "test.cloudflareaccess.com";
process.env.CF_ACCESS_AUD = "test-app";
const { publicKey, privateKey } = await generateKeyPair("RS256");
const key = { ...await exportJWK(publicKey), kid: "test" };
globalThis.fetch = async url => {
  assert.equal(String(url), issuer + "/cdn-cgi/access/certs");
  return Response.json({ keys: [key] });
};
const { registerMcp } = await import("../apps/api/src/routes/mcp.ts");
const app = Fastify();
registerMcp(app);
const call = (token, url = "/mcp") => app.inject({
  method: "POST", url,
  headers: { host: "localhost", accept: "application/json, text/event-stream",
    ...(token && { "cf-access-jwt-assertion": token }) },
  payload: { jsonrpc: "2.0", id: 1, method: "initialize",
    params: { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "test", version: "1" } } },
});
const sign = (claims = {}) => new SignJWT({ iss: issuer, aud: ["test-app"], exp: Math.floor(Date.now()/1000) + 60, ...claims })
  .setProtectedHeader({ alg: "RS256", kid: "test" }).sign(privateKey);

assert.equal((await call(null, "/api/mcp")).statusCode, 404);
for (const token of [null, "invalid", await sign({ aud: "other" }), await sign({ exp: 1 }), await sign({ iss: "other" })]) {
  assert.equal((await call(token)).statusCode, 401);
}
const ok = await call(await sign());
assert.equal(ok.statusCode, 200, ok.body);
assert.match(ok.body, /serverInfo/);
await app.close();
