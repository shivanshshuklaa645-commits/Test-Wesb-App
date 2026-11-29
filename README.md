# FORME Ultimate — Social + Fitness

## Run locally
Requires Node.js 22.22.0 or compatible Node 22 LTS.
1. Copy `.env.example` to `.env`.
2. Set a private `JWT_SECRET` (32+ random characters) and `SUPER_ADMIN_EMAIL`.
3. Run `npm install`
4. Run `npm start`
5. Open `http://localhost:3000`

## Render
- Runtime: Node
- Build command: `npm install`
- Start command: `npm start`
- Root directory: blank
- Node version is pinned by `.node-version` to 22.22.0.
- Add `JWT_SECRET` and `SUPER_ADMIN_EMAIL` in Render Environment settings.

## Structure
- `public/index.html`: integrated FORME dashboard and fitness tools.
- `public/assets/style.css` and `public/assets/app.js`: shared styles and interactive local planner.
- `public/pages/`: existing social pages and Super Admin page.
- `server.js`: existing Express API/backend.

## Important
This is a development starter, not a production-ready social network. Fitness planner, meal ideas, water log and notes are saved in the current browser using localStorage; they are not synced to the account or server. Social pages use the API. Configure persistent database and upload storage before real users or important data. Do not commit `.env` or secrets to GitHub.
