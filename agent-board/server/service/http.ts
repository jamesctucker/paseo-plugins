import { createServer, type IncomingMessage } from "node:http";
import { timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { hostSchema, snapshotSchema } from "../../shared/sync";
import type { openBoard } from "./store";

export const clientsSchema = z.array(hostSchema.extend({ token: z.string().regex(/^[a-f0-9]{64}$/) })).min(1)
  .refine(rows => new Set(rows.map(row => row.token)).size === rows.length, "Duplicate credentials");

async function readBody(req: IncomingMessage) {
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of req) {
    bytes += chunk.length;
    if (bytes > 8 * 1024 * 1024) throw new Error("Board too large");
    chunks.push(chunk);
  }
  return snapshotSchema.parse(JSON.parse(Buffer.concat(chunks).toString("utf8")));
}

export function boardServer(store: ReturnType<typeof openBoard>, clients: z.infer<typeof clientsSchema>) {
  return createServer(async (req, res) => {
    const respond = (status: number, data?: unknown) => {
      res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
      res.end(JSON.stringify(data));
    };
    const auth = Buffer.from(req.headers.authorization ?? "");
    const host = clients.find(client => {
      const expected = Buffer.from("Bearer " + client.token);
      return auth.length === expected.length && timingSafeEqual(auth, expected);
    });
    if (!host) return respond(401);
    if (req.url !== "/v1/board") return respond(404);
    try {
      if (req.method === "GET") return respond(200, store.read());
      if (req.method !== "PUT") return respond(405);
      const input = await readBody(req).catch(() => null);
      if (!input) return respond(400);
      const result = store.save(input, host);
      if (!result) return respond(403);
      respond(result.status === "saved" ? 200 : 409, result);
    } catch {
      respond(500);
    }
  });
}
