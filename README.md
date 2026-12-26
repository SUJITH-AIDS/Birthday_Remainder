# LifeRemind

LifeRemind is a responsive event and personal-date reminder app. It has a React/TypeScript PWA client, an Express API, SQLite persistence, per-account event privacy, and a server-side reminder queue. The API scheduler continues to calculate and dispatch reminders while no browser tab is open. Web Push delivery is optional and requires VAPID keys; without those keys, due reminders are still recorded and can appear as browser notifications while the app is open.

## What works

- Account registration and sign-in with bcrypt password hashes and signed, expiring API tokens.
- User-owned events and categories stored in SQLite; birthdays, anniversaries, milestones, family events, work dates, and custom categories.
- Event descriptions, dates with or without a year, time, place, notes, image URL, repeat rules, reminder offsets and time, and sound choice.
- Yearly, monthly, weekly, daily, one-time, and custom-month-interval recurrence, with local-date calculations and leap-day handling.
- Dashboard countdowns, birthday and anniversary collections, category search/filtering, monthly calendar, date selection, editing, and deletion.
- Persisted reminder schedules and notification history; optional Web Push from a running server, with service-worker notifications.
- Custom snooze duration, dismiss, sound preview, editable wish templates, WhatsApp sharing, `.ics` downloads, JSON backup/restore, light/dark theme, and installable PWA shell.
- Monthly, weekly, daily, and yearly calendar views; click a date to inspect it or add an event.

Wish text is generated from local templates rather than an external AI service, so no event or account information is shared with a third party.

## Requirements

- Node.js 20.19+ or 22.12+ (Node.js 26 also works)
- npm

`better-sqlite3` includes a native module. On platforms without a matching prebuilt binary, its install may require Python and a C/C++ build toolchain.

## Local development

```powershell
cd liferemind
npm install
Copy-Item .env.example .env
npm run dev
```

The Vite client is available at `http://localhost:5173`; `/api` requests are proxied to the Express API at `http://localhost:3001`. The SQLite database is created automatically at `data/liferemind.sqlite`. Create an account in the app to get started.

The development server uses a local-only fallback JWT secret and prints a warning. Set a unique secret in `.env` before exposing the API:

```powershell
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Copy the printed value to `JWT_SECRET` in `.env`.

The SQLite database and its WAL files are local application data and are excluded from version control.

## Production build and run

```powershell
npm install
npm run build
$env:NODE_ENV = "production"
$env:JWT_SECRET = "a-long-random-secret-value"
npm start
```

The API serves the compiled client from `dist` on port `3001` by default. Set `PORT` to change it. Use HTTPS in production; browsers only allow service workers, notifications, and push subscriptions on HTTPS (or localhost). Run the Node process under a process manager and back up the `data` directory.

## Background Web Push (optional)

The durable reminder queue runs in the API process and records due notifications in SQLite. To deliver notifications when the app is closed, configure a VAPID key pair and keep the API process running:

```powershell
npx web-push generate-vapid-keys
$env:VAPID_PUBLIC_KEY = "..."
$env:VAPID_PRIVATE_KEY = "..."
$env:VAPID_SUBJECT = "mailto:you@example.com"
npm start
```

Then open **Notifications → Enable browser alerts** in each browser/device. The browser permission and push subscription are per device. The client also refreshes persisted notification history while open; browser polling is not used as the reminder scheduler.

## Data and privacy

- SQLite is the system of record. Accounts are isolated by user ID in event, category, notification, and push-subscription queries.
- Passwords are hashed with bcrypt. API tokens expire after seven days.
- Set a strong `JWT_SECRET` and HTTPS in production; the development fallback must not be used for a deployed instance.
- The database is created in `data/`; protect that directory and include it in backups. JSON event export can be downloaded from **Settings**.
- Image fields accept an image URL; avoid URLs that expose private resources. Wish text generation is local and WhatsApp sharing only sends the text after the user selects the share action.

## Project layout

```text
src/             React pages, event flows, and application styles
server/          Express API, authentication, SQLite schema, reminder scheduler
public/          PWA manifest, icon, and service worker
data/            Runtime SQLite database (created on first launch)
```

## Notes

- Reminders are calculated in the account's IANA timezone. The timezone is captured at registration and updated when profile settings are saved.
- Web Push requires a supported browser and HTTPS outside localhost. Push delivery is best effort; failed sends remain visible in notification history.
- The current deployment model is a single API process with a local SQLite database. For multi-instance horizontal scaling, move scheduling and persistence to a shared database/queue before running multiple API replicas.
