const { resolveDatabaseUrl, openDatabase, initSchema } = require("../src/server/db");
const { createApp } = require("../src/server/app");
const { getSecret } = require("../src/server/session");

let appPromise = null;

/**
 * Lazily initializes the Neon client, schema, and Express app once per warm instance.
 * @returns {Promise<import("express").Express>}
 */
function getApp() {
  if (!appPromise) {
    appPromise = (async () => {
      getSecret();
      const db = await openDatabase(resolveDatabaseUrl());
      await initSchema(db);
      return createApp({ db });
    })().catch((err) => {
      appPromise = null;
      throw err;
    });
  }
  return appPromise;
}

/**
 * Vercel Serverless Function entrypoint.
 * @param {import("http").IncomingMessage} req
 * @param {import("http").ServerResponse} res
 */
module.exports = async function handler(req, res) {
  try {
    const app = await getApp();
    await new Promise((resolve, reject) => {
      res.on("finish", resolve);
      res.on("close", resolve);
      res.on("error", reject);
      app(req, res);
    });
  } catch (err) {
    console.error("Vercel handler initialization failed:", err.message);
    if (!res.headersSent) {
      res.statusCode = 500;
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify({ error: "Internal server error" }));
    }
  }
};
