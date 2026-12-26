import { linkSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { sql, closeDb } from "@aihot/backend/db";
import { assertSupportedConfig } from "@aihot/backend/sources/config-keys";

const file = "/config/sources.json";
const source = z.strictObject({
  id: z.string().trim().min(1),
  name: z.string().trim().min(1),
  kind: z.enum(["rss", "web_list", "json_list", "x_search", "mp_account", "external"]),
  config: z.record(z.string(), z.unknown()),
  tier: z.enum(["T1", "T1_5", "T2", "EXCLUDE_MP"]).default("T2"),
  owner_entity_id: z.string().nullable().default(null),
  participation_mode: z.enum(["editorial", "hot_signal", "isolated"]).default("editorial"),
  interval_minutes: z.int().min(1).max(1440).default(60),
  tags: z.array(z.string()).default([]),
  site_fulltext: z.boolean().default(false),
  syndicate_fulltext: z.boolean().default(false),
  enabled: z.boolean().default(true),
});

function load(existing) {
  try {
    return JSON.parse(readFileSync(file, "utf8").replace(/^\uFEFF/, "")).sources;
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }

  const sources = existing.length ? existing :
    JSON.parse(readFileSync(new URL("../industry/sources.json", import.meta.url), "utf8")).sources;
  // 只發布完整檔案，並保留同時由使用者建立的設定。
  const temp = file + "." + randomUUID();
  writeFileSync(temp, JSON.stringify({ sources }, null, 2) + "\n", { mode: 0o600, flag: "wx" });
  try {
    linkSync(temp, file);
  } finally {
    unlinkSync(temp);
  }
  return sources;
}

try {
  const result = await sql.begin(async tx => {
    await tx`SET LOCAL lock_timeout = '15s'`;
    await tx`LOCK TABLE sources IN SHARE ROW EXCLUSIVE MODE`;
    const rows = await tx`SELECT ${tx(Object.keys(source.shape))} FROM sources ORDER BY id`;
    const existing = new Map(rows.map(row => [row.id, row]));
    const sources = z.array(source).min(1).parse(load(rows.filter(row => !row.tags.includes("ingest:auto-created"))));
    const ids = new Set();
    let changed = 0;
    for (const s of sources) {
      if (ids.has(s.id)) throw new Error("信源 ID 重複：" + s.id);
      ids.add(s.id);
      assertSupportedConfig(s.kind, s.config);
      if (["rss", "web_list", "json_list"].includes(s.kind)) {
        z.url({ protocol: /^https?$/ }).parse(s.kind === "rss" ? s.config.feedUrl : s.config.url);
      }
      const before = existing.get(s.id);
      if (before && isDeepStrictEqual({ ...before }, s)) continue;
      const { id, ...values } = s;
      values.config = tx.json(s.config);
      if (!before) {
        await tx`INSERT INTO sources ${tx({ id, ...values, health: s.enabled ? "unknown" : "paused", next_fetch_at: tx`now()` })}`;
      } else {
        const moved = before.kind !== s.kind || !isDeepStrictEqual(before.config, s.config);
        await tx`UPDATE sources SET ${tx(values)}, updated_at = now(),
          cursor = CASE WHEN ${moved} THEN NULL ELSE cursor END,
          health = CASE WHEN NOT ${s.enabled} THEN 'paused' WHEN NOT enabled OR ${moved} THEN 'unknown' ELSE health END,
          next_fetch_at = CASE WHEN ${s.enabled} AND (NOT enabled OR ${moved} OR interval_minutes <> ${s.interval_minutes})
            THEN now() ELSE next_fetch_at END WHERE id = ${id}`;
      }
      changed++;
    }
    const paused = await tx`UPDATE sources SET enabled = false, health = 'paused', updated_at = now()
      WHERE enabled AND NOT ('ingest:auto-created' = ANY(tags)) AND id NOT IN ${tx([...ids])}`;
    return { changed, paused: paused.count };
  });
  console.log("sources.json", result);
} finally {
  await closeDb();
}
