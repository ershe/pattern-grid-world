import type { IncomingMessage, ServerResponse } from "node:http";
import type { Express } from "express";
import { createApp } from "../src/server/app.ts";
import { initSchema, openDatabase, resolveDatabaseUrl } from "../src/server/db.ts";
import { getSecret } from "../src/server/session.ts";

let appPromise: Promise<Express> | null = null;

/**
 * Lazily initializes the Neon client, schema, and Express app once per warm instance.
 */
function getApp(): Promise<Express> {
  if (!appPromise) {
    appPromise = (async () => {
      getSecret();
      const db = await openDatabase(resolveDatabaseUrl());
      await initSchema(db);
      return createApp({ db });
    })().catch((err: unknown) => {
      appPromise = null;
      throw err;
    });
  }
  return appPromise;
}

/**
 * Vercel Serverless Function entrypoint.
 */
export default async function handler(
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  try {
    const app = await getApp();
    await new Promise<void>((resolve, reject) => {
      res.on("finish", resolve);
      res.on("close", resolve);
      res.on("error", reject);
      app(req, res);
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error("Vercel handler initialization failed:", message);
    if (!res.headersSent) {
      res.statusCode = 500;
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify({ error: "Internal server error" }));
    }
  }
}
