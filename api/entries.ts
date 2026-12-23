import type { VercelRequest, VercelResponse } from "@vercel/node";
import { z } from "zod";
import { getSql } from "./_lib/db.js";
import { sendJson } from "./_lib/json.js";

const postSchema = z.object({
  count: z.number().int().min(1).max(500),
  idempotencyKey: z.string().trim().min(8).max(128).optional(),
});

type EntryRow = {
  id: bigint | number;
  count: number;
  performedAt: Date | string;
};

function readBody(req: VercelRequest): unknown {
  if (req.body == null) return null;
  if (typeof req.body === "string") {
    try {
      return JSON.parse(req.body) as unknown;
    } catch {
      return null;
    }
  }
  return req.body;
}

function formatEntry(row: EntryRow) {
  return {
    id: Number(row.id),
    count: row.count,
    performedAt:
      row.performedAt instanceof Date
        ? row.performedAt.toISOString()
        : new Date(row.performedAt).toISOString(),
  };
}

function isUndefinedColumnError(e: unknown): boolean {
  return (
    typeof e === "object" &&
    e !== null &&
    "code" in e &&
    (e as { code?: unknown }).code === "42703"
  );
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method === "POST") {
    const parsed = postSchema.safeParse(readBody(req));
    if (!parsed.success) {
      sendJson(res, 400, { error: "Invalid body", details: parsed.error.flatten() });
      return;
    }
    const { count, idempotencyKey } = parsed.data;
    const at = new Date();

    try {
      const sql = getSql();
      let row: EntryRow | undefined;
      let statusCode = 201;

      if (idempotencyKey) {
        try {
          const inserted = await sql`
            INSERT INTO entries (count, performed_at, idempotency_key)
            VALUES (${count}, ${at}, ${idempotencyKey})
            ON CONFLICT (idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING
            RETURNING id, count, performed_at AS "performedAt"
          `;
          row = inserted[0] as EntryRow | undefined;
          if (!row) {
            const existing = await sql`
              SELECT id, count, performed_at AS "performedAt"
              FROM entries
              WHERE idempotency_key = ${idempotencyKey}
              LIMIT 1
            `;
            row = existing[0] as EntryRow | undefined;
            if (row && Number(row.count) !== count) {
              sendJson(res, 409, {
                error: "Idempotency key already used with a different rep count",
              });
              return;
            }
            statusCode = 200;
          }
        } catch (err) {
          // Graceful fallback when db/003_entry_idempotency.sql has not been applied yet.
          if (!isUndefinedColumnError(err)) throw err;
        }
      }

      if (!row) {
        const rows = await sql`
          INSERT INTO entries (count, performed_at)
          VALUES (${count}, ${at})
          RETURNING id, count, performed_at AS "performedAt"
        `;
        row = rows[0] as EntryRow;
      }

      sendJson(res, statusCode, { entry: formatEntry(row) });
    } catch (e) {
      console.error(e);
      sendJson(res, 500, { error: "Server error" });
    }
    return;
  }

  if (req.method === "DELETE") {
    const rawId = req.query.id;
    const idStr = Array.isArray(rawId) ? rawId[0] : rawId;
    const idParsed = z.coerce.number().int().positive().safeParse(idStr);
    if (!idParsed.success) {
      sendJson(res, 400, { error: "Missing or invalid id" });
      return;
    }
    const id = idParsed.data;
    try {
      const sql = getSql();
      const rows = await sql`
        DELETE FROM entries WHERE id = ${id} RETURNING id
      `;
      if (!Array.isArray(rows) || rows.length === 0) {
        sendJson(res, 404, { error: "Not found" });
        return;
      }
      sendJson(res, 200, { ok: true });
    } catch (e) {
      console.error(e);
      sendJson(res, 500, { error: "Server error" });
    }
    return;
  }

  sendJson(res, 405, { error: "Method not allowed" });
}
