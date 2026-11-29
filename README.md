# FORME SOCIAL — Separate pages bundle

Each page has its own URL and HTML file. All pages share one backend API and shared CSS/JS assets.

## Pages
- `/pages/login.html`
- `/pages/feed.html`
- `/pages/stories.html`
- `/pages/explore.html`
- `/pages/communities.html`
- `/pages/messages.html`
- `/pages/profile.html`
- `/pages/admin.html` (role-protected Super Admin / Admin console)

## Run
1. Install Node.js 20+
2. Copy `.env.example` to `.env`
3. Put a long random JWT_SECRET (32+ characters) in `.env`
4. Register the account you want to make Super Admin, then set `SUPER_ADMIN_EMAIL` in `.env` to that exact email and restart the server. Only an existing account with that email is promoted.
5. Run `npm install`
6. Run `npm start`
7. Open `http://localhost:3000`

Each page can then be opened directly by its route above. The backend and database are shared; don't open the HTML files using file:// because API requests need the running server.

## Page ZIPs
The individual ZIP files each contain that page plus shared assets and the backend starter. The master ZIP contains everything at once.

## Production note
This is a functional development starter, not production-ready. This build includes database-backed roles, Super Admin bootstrap by registered email, user suspension/restoration, admin role assignment, report queue, content removal and audit logs. It remains a development starter: add email verification, password recovery, CSRF/session hardening, immutable external audit storage, cloud media storage, HTTPS, backups, privacy controls, security review and deployment configuration before public launch.
