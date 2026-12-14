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

  app.use(express.static(publicDir));
  app.use("/api/leaderboard", createLeaderboardRouter({ db }));
  app.use("/api", sessionMiddleware);
  app.use("/api/states", createStatesRouter({ db, getNow }));
  app.use("/api/session", createSessionRouter({ db, getNow }));
  app.use("/api/ml", createMlRouter({ db, getNow }));

  // Keep error responses generic so internal paths or stack traces never leak to clients.
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const message = err instanceof Error ? err.message : String(err);
    console.error("Unhandled server error:", message);
    res.status(500).json({ error: "Internal server error" });
  });

  return app;
}
