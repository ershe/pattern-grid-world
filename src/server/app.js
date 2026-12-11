const path = require("node:path");
const express = require("express");
const { createStatesRouter } = require("./routes");

const DEFAULT_PUBLIC_DIR = path.resolve(__dirname, "../../public");

/**
 * Builds the Express application with injected dependencies.
 * @param {{ db: import("@neondatabase/serverless").NeonQueryFunction<false, false>, publicDir?: string, getNow?: () => Date }} options
 * @returns {express.Express}
 */
function createApp({ db, publicDir = DEFAULT_PUBLIC_DIR, getNow = () => new Date() }) {
  const app = express();

  app.use(express.static(publicDir));
  app.use("/api/states", createStatesRouter({ db, getNow }));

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
