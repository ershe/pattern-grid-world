import { createApp } from "./app.ts";
import { closeDatabase, initSchema, openDatabase, resolveDatabaseUrl } from "./db.ts";
import { getSecret } from "./session.ts";

const DEFAULT_PORT = 3000;

async function main(): Promise<void> {
  getSecret();
  const port = Number(process.env.PORT) || DEFAULT_PORT;
  const databaseUrl = resolveDatabaseUrl();

  const db = await openDatabase(databaseUrl);
  await initSchema(db);

  const app = createApp({ db });
  const server = app.listen(port, () => {
    console.log(`Pattern Grid World running at http://localhost:${port}`);
  });

  const shutdown = async (): Promise<void> => {
    server.close(async () => {
      await closeDatabase();
      process.exit(0);
    });
  };

  process.on("SIGINT", () => {
    void shutdown();
  });
  process.on("SIGTERM", () => {
    void shutdown();
  });
}

main().catch((err: unknown) => {
  const message = err instanceof Error ? err.message : String(err);
  console.error("Failed to start server:", message);
  process.exit(1);
});
