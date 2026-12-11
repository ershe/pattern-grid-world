# Pattern Grid World

An interactive square (`4×4`, `6×6`, `8×8`, `12×12`, `16×16`) triangle pattern editor with Norse circuit synergy and SQLite persistence.

## Project Structure

```text
pattern-grid-world/
├── data/
│   └── triangle.db          # SQLite database
├── public/
│   ├── index.html           # Main UI
│   ├── css/styles.css       # Triangle clip-path & grid styles
│   └── js/app.js            # Grid interaction & API client
├── src/
│   └── server/
│       ├── index.js         # Entrypoint (config, DB init, HTTP server)
│       ├── app.js           # Express app factory
│       ├── db.js            # SQLite helpers
│       └── routes.js        # /api/states endpoints & validation
└── tests/
    └── server.test.js       # Server & validation tests
```

## Getting Started

```bash
npm install
npm start
```

Open `http://localhost:3000`.

### Scripts

- `npm start` — Start the Express server (`PORT` defaults to `3000`, `DB_PATH` defaults to `data/triangle.db`).
- `npm run dev` — Start with `nodemon` for auto-reload.
- `npm test` — Run unit and integration tests using `node --test`.
