# Pattern Grid World

An interactive square (`4×4`, `6×6`, `8×8`, `12×12`, `16×16`) triangle pattern editor with Norse circuit synergy, a $D_4$ lattice symmetry engine (9 global point symmetries + 2×2 Mosaic Tessellation), Vite frontend bundling, and Neon Postgres persistence.

## Project Structure

```text
pattern-grid-world/
├── api/
│   └── index.js                     # Vercel serverless entrypoint
├── docs/
│   └── symmetry-engine-spec.md      # Mathematical specification (D4 lattice)
├── src/
│   ├── client/                      # Vite frontend root
│   │   ├── index.html
│   │   ├── css/styles.css           # Tailwind CSS v4 + grid/triangle styles
│   │   └── js/
│   │       ├── symmetry/            # D4 transforms, detector, generator, scoring, themes, circuit
│   │       └── app/                 # Grid UI, stats, drawer, dialog, API client
│   └── server/
│       ├── index.js                 # Express entrypoint (config, DB init, HTTP server)
│       ├── app.js                   # Express app factory (serves dist/ or src/client/)
│       ├── db.js                    # Neon Postgres queries & schema initialization
│       └── routes.js                # /api/states endpoints & server-side symmetry verification
├── tests/
│   ├── server.test.js               # Server, validation & API integration tests
│   └── synergy.test.js              # Symmetry engine, generator & synergy tests
├── vite.config.mjs                  # Vite config (root: src/client, outDir: dist)
└── vercel.json                      # Vercel build & API rewrite config
```

## Getting Started

1. Set `DATABASE_URL` in `.env` (see `.env.example`).
2. Install dependencies, build the client, and start the server:

```bash
npm install
npm run build
npm start
```

Open `http://localhost:3000`.

For frontend development with hot module replacement (HMR), run `npm run dev` in one terminal (Express API on port `3000`) and `npm run dev:client` in another (Vite dev server with `/api` proxy).

### Scripts

- `npm run build` — Build the production client bundle into `dist/` via Vite.
- `npm run dev:client` — Start the Vite dev server with HMR and `/api` proxy.
- `npm start` — Start the Express server (`PORT` defaults to `3000`).
- `npm run dev` — Start the Express server with `nodemon` auto-reload.
- `npm run preview` — Preview the built `dist/` bundle via Vite.
- `npm test` — Run all unit and integration tests using `node --test`.
