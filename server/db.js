import Database from "better-sqlite3";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const dataDirectory = path.resolve(here, "../data");
mkdirSync(dataDirectory, { recursive: true });

export const db = new Database(path.join(dataDirectory, "liferemind.sqlite"));
db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE COLLATE NOCASE,
    password_hash TEXT NOT NULL,
    timezone TEXT NOT NULL DEFAULT 'UTC',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS events (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    category TEXT NOT NULL,
    person_name TEXT NOT NULL DEFAULT '',
    event_date TEXT NOT NULL,
    has_year INTEGER NOT NULL DEFAULT 1,
    event_time TEXT,
    description TEXT NOT NULL DEFAULT '',
    location TEXT NOT NULL DEFAULT '',
    image TEXT NOT NULL DEFAULT '',
    notes TEXT NOT NULL DEFAULT '',
    recurrence_type TEXT NOT NULL DEFAULT 'yearly',
    recurrence_interval INTEGER NOT NULL DEFAULT 1,
    reminders_json TEXT NOT NULL DEFAULT '[]',
    sound TEXT NOT NULL DEFAULT 'chime',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE INDEX IF NOT EXISTS events_by_owner ON events(user_id, event_date);
  CREATE TABLE IF NOT EXISTS notifications (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
    reminder_index INTEGER NOT NULL,
    original_scheduled_at TEXT NOT NULL,
    scheduled_at TEXT NOT NULL,
    sent_at TEXT,
    status TEXT NOT NULL DEFAULT 'scheduled',
    snooze_minutes INTEGER NOT NULL DEFAULT 10,
    title TEXT NOT NULL,
    message TEXT NOT NULL,
    UNIQUE(event_id, reminder_index, scheduled_at)
  );
  CREATE TABLE IF NOT EXISTS push_subscriptions (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    endpoint TEXT NOT NULL UNIQUE,
    subscription_json TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS categories (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    UNIQUE(user_id, name)
  );
`);

const userColumns = db.prepare("PRAGMA table_info(users)").all().map((column) => column.name);
if (!userColumns.includes("timezone")) db.exec("ALTER TABLE users ADD COLUMN timezone TEXT NOT NULL DEFAULT 'UTC'");
const notificationColumns = db.prepare("PRAGMA table_info(notifications)").all().map((column) => column.name);
if (!notificationColumns.includes("snooze_minutes")) db.exec("ALTER TABLE notifications ADD COLUMN snooze_minutes INTEGER NOT NULL DEFAULT 10");
if (!notificationColumns.includes("original_scheduled_at")) {
  db.exec("ALTER TABLE notifications ADD COLUMN original_scheduled_at TEXT");
  db.exec("UPDATE notifications SET original_scheduled_at=scheduled_at WHERE original_scheduled_at IS NULL");
}
