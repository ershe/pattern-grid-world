import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express, { type Express, type NextFunction, type Request, type Response } from "express";
import type { DbClient } from "./db.ts";
import {
  createLeaderboardRouter,
  createMlRouter,
  createSessionRouter,
  createStatesRouter,
} from "./routes.ts";
import { sessionMiddleware } from "./session.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIST_DIR = path.resolve(__dirname, "../../dist");
const CLIENT_DIR = path.resolve(__dirname, "../client");

export interface CreateAppOptions {
  db: DbClient;
  publicDir?: string;
  getNow?: () => Date;
}

function resolveDefaultPublicDir(): string {
  return fs.existsSync(DIST_DIR) ? DIST_DIR : CLIENT_DIR;
}

/**
 * Builds the Express application with injected dependencies.
 */
export function createApp({
  db,
  publicDir = resolveDefaultPublicDir(),
  getNow = () => new Date(),
}: CreateAppOptions): Express {
  const app = express();
  // Trust the immediate reverse proxy hop so req.ip reflects the proxy-appended client IP.
  app.set("trust proxy", 1);

  app.use(express.static(publicDir));
  app.use(express.json({ limit: "256kb" }));
  app.use("/api/leaderboard", createLeaderboardRouter({ db }));
  app.use("/api", sessionMiddleware);
  app.use("/api/states", createStatesRouter({ db, getNow }));
  app.use("/api/session", createSessionRouter({ db, getNow }));
  app.use("/api/ml", createMlRouter({ db, getNow }));

  // Keep error responses generic so internal paths or stack traces never leak to clients.
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const status =
      typeof err === "object" && err !== null && "status" in err
        ? (err as { status?: unknown }).status
        : undefined;
    if (status === 413) {
      res.status(413).json({ error: "Request body too large." });
      return;
    }
    if (err instanceof SyntaxError && status === 400) {
      res.status(400).json({ error: "Invalid JSON request body." });
      return;
    }
    const message = err instanceof Error ? err.message : String(err);
    console.error("Unhandled server error:", message);
    res.status(500).json({ error: "Internal server error" });
  });

  return app;
}
