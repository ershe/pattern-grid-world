const fs = require("node:fs");
const path = require("node:path");
const sqlite3 = require("sqlite3").verbose();

const CREATE_STATE_TABLE_SQL = `
  CREATE TABLE IF NOT EXISTS statetb (
    id INTEGER PRIMARY KEY,
    state TEXT NOT NULL,
    date_created TEXT NOT NULL,
    achievement TEXT,
    duration_ms INTEGER,
    triggers INTEGER
  )
`;

const SELECT_ALL_STATES_SQL =
  "SELECT id, state, date_created, achievement, duration_ms, triggers FROM statetb ORDER BY id DESC";
const INSERT_STATE_SQL =
  "INSERT INTO statetb (state, date_created, achievement, duration_ms, triggers) VALUES (?, ?, ?, ?, ?)";

const OPTIONAL_COLUMNS = [
  { name: "achievement", definition: "TEXT" },
  { name: "duration_ms", definition: "INTEGER" },
  { name: "triggers", definition: "INTEGER" },
];

/**
 * Opens a SQLite database connection. Creates the parent directory if needed.
 * @param {string} dbPath
 * @returns {Promise<sqlite3.Database>}
 */
function openDatabase(dbPath) {
  if (dbPath !== ":memory:") {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }

  return new Promise((resolve, reject) => {
    const db = new sqlite3.Database(dbPath, (err) => {
      if (err) {
        reject(err);
        return;
      }
      resolve(db);
    });
  });
}

function runSql(db, sql) {
  return new Promise((resolve, reject) => {
    db.run(sql, (err) => {
      if (err) {
        reject(err);
        return;
      }
      resolve();
    });
  });
}

/**
 * Ensures the pattern state table and optional metadata columns exist.
 * @param {sqlite3.Database} db
 * @returns {Promise<void>}
 */
async function initSchema(db) {
  await runSql(db, CREATE_STATE_TABLE_SQL);

  const columns = await new Promise((resolve, reject) => {
    db.all("PRAGMA table_info(statetb)", [], (err, rows) => {
      if (err) {
        reject(err);
        return;
      }
      resolve(rows);
    });
  });

  const existingNames = new Set(columns.map((col) => col.name));
  for (const col of OPTIONAL_COLUMNS) {
    if (!existingNames.has(col.name)) {
      await runSql(db, `ALTER TABLE statetb ADD COLUMN ${col.name} ${col.definition}`);
    }
  }
}

/**
 * Lists all saved pattern states, newest first.
 * @param {sqlite3.Database} db
 * @returns {Promise<Array<{ id: number, state: string, date_created: string }>>}
 */
function listStates(db) {
  return new Promise((resolve, reject) => {
    db.all(SELECT_ALL_STATES_SQL, [], (err, rows) => {
      if (err) {
        reject(err);
        return;
      }
      resolve(rows);
    });
  });
}

/**
 * Inserts a new pattern state row.
 * @param {sqlite3.Database} db
 * @param {{ state: string, dateCreated: string, achievement?: string | null, durationMs?: number | null, triggers?: number | null }} entry
 * @returns {Promise<{ id: number }>}
 */
function createState(db, { state, dateCreated, achievement = null, durationMs = null, triggers = null }) {
  return new Promise((resolve, reject) => {
    db.run(
      INSERT_STATE_SQL,
      [state, dateCreated, achievement, durationMs, triggers],
      function onInsert(err) {
        if (err) {
          reject(err);
          return;
        }
        resolve({ id: this.lastID });
      }
    );
  });
}

/**
 * Closes the SQLite database connection.
 * @param {sqlite3.Database} db
 * @returns {Promise<void>}
 */
function closeDatabase(db) {
  return new Promise((resolve, reject) => {
    db.close((err) => {
      if (err) {
        reject(err);
        return;
      }
      resolve();
    });
  });
}

module.exports = {
  openDatabase,
  initSchema,
  listStates,
  createState,
  closeDatabase,
};
