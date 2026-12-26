import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const targetFile = process.argv[2] || "packages/backend/src/providers/llm.ts";
const fullPath = path.resolve(targetFile);

console.log(`[Patch] Patching ${fullPath} for Anthropic Messages API support...`);
let raw = readFileSync(fullPath, "utf8");
const isCrlf = raw.includes("\r\n");
let content = raw.replace(/\r\n/g, "\n");

const originalTarget = "  const body: Record<string, unknown> = {";
const patchedTarget = `  const isAnthropic = baseUrl.includes("anthropic.com") || process.env.LLM_PROVIDER === "anthropic";
  const url = isAnthropic
    ? (baseUrl.endsWith("/v1") ? \`\${baseUrl}/messages\` : \`\${baseUrl.replace(/\\/$/, "")}/v1/messages\`)
    : \`\${baseUrl.replace(/\\/$/, "")}/chat/completions\`;
  const headers: Record<string, string> = isAnthropic
    ? { "content-type": "application/json", "x-api-key": apiKey, "anthropic-version": "2023-06-01" }
    : { "content-type": "application/json", authorization: \`Bearer \${apiKey}\` };

  // For Anthropic, temperature must NOT be sent for newer/reasoning models (causes HTTP 400)
  const body: Record<string, unknown> = isAnthropic
    ? {
        model: spec.model,
        max_tokens: maxTokens,
        ...(prompt.system ? { system: prompt.system } : {}),
        messages: [{ role: "user", content: typeof prompt.content === "string" ? prompt.content : JSON.stringify(prompt.content) }],
        ...(spec.extra ?? {}),
      }
    : {`;

const originalFetch = `res = await fetch(\`\${baseUrl.replace(/\\/$/, "")}/chat/completions\`, {`;
const patchedFetch = "res = await fetch(url, {";
const originalHeaders = `headers: { "content-type": "application/json", authorization: \`Bearer \${apiKey}\` },`;

// 3. Normalize JSON response
const originalJsonParse = `      let json: Record<string, unknown>;
      try {
        json = JSON.parse(text);
        if (!json || typeof json !== "object" || Array.isArray(json)) throw new Error("Expected a response object");
      } catch {
        json = { unparsable: text.slice(0, 20000) };
      }`;

const patchedJsonParse = `      let json: Record<string, unknown>;
      try {
        json = JSON.parse(text);
        if (!json || typeof json !== "object" || Array.isArray(json)) throw new Error("Expected a response object");
        if (isAnthropic && Array.isArray((json as any).content)) {
          const textContent = ((json as any).content as Array<{ type: string; text?: string }>)
            .filter((c: any) => c.type === "text" && c.text)
            .map((c: any) => c.text)
            .join("");
          (json as any).choices = [
            {
              message: { content: textContent },
              finish_reason: (json as any).stop_reason === "max_tokens" ? "length" : (json as any).stop_reason,
            }
          ];
          const usage = (json as any).usage as { input_tokens?: number; output_tokens?: number } | undefined;
          if (usage) {
            (json as any).usage = {
              prompt_tokens: usage.input_tokens ?? 0,
              completion_tokens: usage.output_tokens ?? 0,
            };
          }
        }
      } catch {
        json = { unparsable: text.slice(0, 20000) };
      }`;

const replacements = [
  [originalTarget, patchedTarget],
  [originalFetch, patchedFetch],
  [originalHeaders, "headers,"],
  [originalJsonParse, patchedJsonParse],
];

if (replacements.every(([, patched]) => content.includes(patched))) {
  console.log("[Patch] Anthropic support already present, skipping.");
  process.exit(0);
}

for (const [original, patched] of replacements) {
  if (content.split(original).length !== 2) {
    throw new Error(`Expected one match in llm.ts for: ${original.trim().split("\n")[0]}`);
  }
  content = content.replace(original, patched);
}

if (isCrlf) {
  content = content.replace(/\n/g, "\r\n");
}

writeFileSync(fullPath, content, "utf8");
console.log("[Patch] Successfully patched llm.ts for Anthropic Messages API!");
