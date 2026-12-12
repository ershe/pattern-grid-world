const { resolveDatabaseUrl, openDatabase, initSchema, closeDatabase } = require("./db");
const { createApp } = require("./app");
const { getSecret } = require("./session");

const DEFAULT_PORT = 3000;

async function main() {
  getSecret();
  const port = Number(process.env.PORT) || DEFAULT_PORT;
  const databaseUrl = resolveDatabaseUrl();

  const db = await openDatabase(databaseUrl);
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
