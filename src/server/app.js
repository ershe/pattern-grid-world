const fs = require("node:fs");
const path = require("node:path");
const express = require("express");
const { createStatesRouter, createSessionRouter } = require("./routes");
const { sessionMiddleware } = require("./session");

const DIST_DIR = path.resolve(__dirname, "../../dist");
const CLIENT_DIR = path.resolve(__dirname, "../client");

function resolveDefaultPublicDir() {
  return fs.existsSync(DIST_DIR) ? DIST_DIR : CLIENT_DIR;
}

/**
 * Builds the Express application with injected dependencies.
 * @param {{ db: import("@neondatabase/serverless").NeonQueryFunction<false, false>, publicDir?: string, getNow?: () => Date }} options
 * @returns {express.Express}
 */
function createApp({
  db,
  publicDir = resolveDefaultPublicDir(),
  getNow = () => new Date(),
}) {
  const app = express();

  app.use(express.static(publicDir));
  app.use("/api", sessionMiddleware);
  app.use("/api/states", createStatesRouter({ db, getNow }));
  app.use("/api/session", createSessionRouter({ db, getNow }));

  // Keep error responses generic so internal paths or stack traces never leak to clients.
  app.use((err, _req, res, _next) => {
    console.error("Unhandled server error:", err.message);
    res.status(500).json({ error: "Internal server error" });
  });

  return app;
}

module.exports = {
  createApp,
};
