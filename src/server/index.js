const path = require("node:path");
const { openDatabase, initSchema, closeDatabase } = require("./db");
const { createApp } = require("./app");

const DEFAULT_PORT = 3000;
const DEFAULT_DB_PATH = path.resolve(__dirname, "../../data/triangle.db");

async function main() {
  const port = Number(process.env.PORT) || DEFAULT_PORT;
  const dbPath = process.env.DB_PATH || DEFAULT_DB_PATH;

  const db = await openDatabase(dbPath);
  await initSchema(db);

  const app = createApp({ db });
  const server = app.listen(port, () => {
    console.log(`Pattern Grid World running at http://localhost:${port}`);
  });

  const shutdown = async () => {
    server.close(async () => {
      await closeDatabase(db);
      process.exit(0);
    });
  };

  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

main().catch((err) => {
  console.error("Failed to start server:", err.message);
  process.exit(1);
});
