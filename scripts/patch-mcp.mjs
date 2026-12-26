import { readFileSync, writeFileSync } from "node:fs";

function patch(file, changes = []) {
  let text = readFileSync(file, "utf8");
  if (!text.includes("/api/mcp")) throw new Error(file + " 缺少 MCP 路徑");
  text = text.replaceAll("/api/mcp", "/mcp");
  for (const [from, to] of changes) {
    if (!text.includes(from)) throw new Error(file + " 找不到 " + from);
    text = text.replace(from, to);
  }
  writeFileSync(file, text);
}

const guard = `
import { createRemoteJWKSet, jwtVerify } from "jose";

const team = process.env.CF_ACCESS_TEAM_DOMAIN ?? "";
const audience = process.env.CF_ACCESS_AUD?.trim();
const issuer = "https://" + team;
const keys = audience && /^[a-z0-9-]+\\.cloudflareaccess\\.com$/.test(team)
  ? createRemoteJWKSet(new URL(issuer + "/cdn-cgi/access/certs"))
  : null;

async function requireAccess(req: FastifyRequest, reply: FastifyReply) {
  reply.header("Cache-Control", "no-store");
  if (!keys) return reply.code(503).send({ error: "mcp_access_not_configured" });
  const token = req.headers["cf-access-jwt-assertion"];
  if (typeof token === "string") {
    try {
      await jwtVerify(token, keys, { issuer, audience, algorithms: ["RS256"], requiredClaims: ["exp"] });
      return;
    } catch (error) {
      req.log.warn({ code: (error as { code?: string }).code }, "MCP Access verification failed");
    }
  }
  return reply.code(401).header("WWW-Authenticate", "Bearer").send({ error: "unauthorized" });
}
`;

patch("apps/api/src/routes/mcp.ts", [
  ["anonymous, read-only", "Cloudflare Access, read-only"],
  ["export function registerMcp(", guard + "\nexport function registerMcp("],
  ['url: "/mcp", bodyLimit: MAX_REQUEST_BODY_SIZE, handler: serve', 'url: "/mcp", onRequest: requireAccess, bodyLimit: MAX_REQUEST_BODY_SIZE, handler: serve'],
  ['const CORS_HEADERS = "', 'const CORS_HEADERS = "Authorization, '],
]);
patch("apps/api/src/http/origin-cache.ts");
patch("apps/api/src/app.ts");
patch("site/public/robots.txt");
patch("apps/web/app/features/agent/panels.tsx", [
  ["匿名只读，不用 token，也不读你的登录状态", "唯讀，請透過 Cloudflare Access 登入"],
  ["anonymous and read-only: no token needed, and it never accesses your account", "read-only with Cloudflare Access OAuth"],
  ["认证选“无”，不要填 API Key", "驗證方式選 OAuth，依提示登入"],
  ['set authentication to "None", and leave the API key empty', 'select OAuth and sign in'],
]);
patch("packages/backend/src/publication/llms.ts", [
  ["全部匿名只读、无需 API Key", "MCP 需透過 Cloudflare Access 登入，其他公開介面可匿名讀取"],
  ["MCP 同样匿名只读", "MCP 需登入，僅供讀取"],
  ["All endpoints are anonymous, read-only and require no API key", "MCP requires Cloudflare Access OAuth. Other public endpoints allow anonymous reads"],
]);
