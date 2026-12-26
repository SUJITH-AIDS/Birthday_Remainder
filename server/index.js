import "dotenv/config";
import express from "express";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { rateLimit } from "express-rate-limit";
import { randomUUID, randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { db } from "./db.js";
import { localTimeAsUtc, occurrenceKeys } from "./recurrence.js";

const webpush = createRequire(import.meta.url)("web-push");
const app = express();
const port = Number(process.env.PORT || 3001);
const production = process.env.NODE_ENV === "production";
const secret = process.env.JWT_SECRET || (!production ? "local-development-secret-change-before-deploy" : "");
if (!secret) throw new Error("JWT_SECRET must be set in production.");
const vapidPublicKey = process.env.VAPID_PUBLIC_KEY || "";
const vapidPrivateKey = process.env.VAPID_PRIVATE_KEY || "";
if (Boolean(vapidPublicKey) !== Boolean(vapidPrivateKey)) throw new Error("Set both VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY, or neither.");
if (vapidPublicKey) webpush.setVapidDetails(process.env.VAPID_SUBJECT || "mailto:admin@example.com", vapidPublicKey, vapidPrivateKey);
app.disable("x-powered-by");
app.use(express.json({ limit: "1mb" }));
app.use("/api/auth", rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { error: "Too many sign-in attempts. Please wait a little and try again." },
}));

const eventCategories = new Set([
  "Birthday", "Marriage Anniversary", "Engagement Anniversary", "Relationship Anniversary",
  "First Meeting Anniversary", "First Date Anniversary", "Wedding Anniversary", "Family Functions",
  "Festivals", "Work Anniversary", "Joining Date", "Graduation Day", "Exam Dates",
  "Housewarming", "Special Occasions", "Custom Events",
]);
const optionalText = (value, max = 5000) => typeof value === "string" && value.length <= max ? value : "";
const validTime = (time) => typeof time === "string" && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time);
const allowedSounds = new Set(["chime", "bell", "soft"]);
const validDate = (date) => {
  if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const parsed = new Date(`${date}T12:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date;
};
const selectUser = db.prepare("SELECT id, name, email, timezone FROM users WHERE id = ?");
const publicEvent = (row) => ({
  id: row.id,
  title: row.title,
  category: row.category,
  personName: row.person_name,
  eventDate: row.event_date,
  hasYear: Boolean(row.has_year),
  eventTime: row.event_time,
  description: row.description,
  location: row.location,
  image: row.image,
  notes: row.notes,
  recurrenceType: row.recurrence_type,
  recurrenceInterval: row.recurrence_interval,
  reminders: JSON.parse(row.reminders_json),
  sound: row.sound,
});
const selectEvents = db.prepare("SELECT * FROM events WHERE user_id = ? ORDER BY event_date ASC");

function authenticate(req, res, next) {
  const token = req.headers.authorization?.replace(/^Bearer\s+/i, "");
  if (!token) return res.status(401).json({ error: "Sign in to continue." });
  try {
    const payload = jwt.verify(token, secret);
    const user = selectUser.get(payload.sub);
    if (!user) return res.status(401).json({ error: "Your session has expired." });
    req.user = user;
    next();
  } catch {
    return res.status(401).json({ error: "Your session has expired." });
  }
}

app.post("/api/auth/register", async (req, res, next) => {
  try {
    const name = optionalText(req.body?.name, 80).trim();
    const email = optionalText(req.body?.email, 254).trim().toLowerCase();
    const password = req.body?.password;
    if (name.length < 2 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || typeof password !== "string" || password.length < 10 || Buffer.byteLength(password, "utf8") > 72) {
      return res.status(400).json({ error: "Enter a name, valid email, and password with 10 to 72 UTF-8 bytes." });
    }
    const timezone = validTimezone(req.body?.timezone);
    if (!timezone) return res.status(400).json({ error: "Choose a valid timezone." });
    const id = randomUUID();
    const hash = await bcrypt.hash(password, 12);
    db.prepare("INSERT INTO users (id, name, email, password_hash, timezone) VALUES (?, ?, ?, ?, ?)").run(id, name, email, hash, timezone);
    const token = jwt.sign({ sub: id }, secret, { expiresIn: "7d" });
    return res.status(201).json({ token, user: selectUser.get(id) });
  } catch (error) {
    if (error?.code === "SQLITE_CONSTRAINT_UNIQUE") return res.status(409).json({ error: "An account with that email already exists." });
    return next(error);
  }
});

app.post("/api/auth/login", async (req, res, next) => {
  try {
    const email = optionalText(req.body?.email, 254).trim().toLowerCase();
    const password = req.body?.password;
    const user = db.prepare("SELECT * FROM users WHERE email = ?").get(email);
    if (!user || typeof password !== "string" || Buffer.byteLength(password, "utf8") > 72 || !(await bcrypt.compare(password, user.password_hash))) {
      return res.status(401).json({ error: "Email or password is incorrect." });
    }
    const token = jwt.sign({ sub: user.id }, secret, { expiresIn: "7d" });
    return res.json({ token, user: selectUser.get(user.id) });
  } catch (error) {
    return next(error);
  }
});

app.get("/api/auth/me", authenticate, (req, res) => res.json({ user: req.user }));

app.get("/api/events", authenticate, (req, res) => {
  res.json(selectEvents.all(req.user.id).map(publicEvent));
});

function normalizeEvent(body) {
  body = body && typeof body === "object" ? body : {};
  const date = body?.eventDate;
  const recurrence = body.recurrenceType ?? "yearly";
  if (!["yearly", "monthly", "weekly", "daily", "once", "custom"].includes(recurrence)) throw new Error("Choose a supported repeat schedule.");
  const recurrenceInterval = Number(body.recurrenceInterval ?? 1);
  if (!Number.isInteger(recurrenceInterval) || recurrenceInterval < 1 || recurrenceInterval > 365) throw new Error("Repeat interval must be between 1 and 365.");
  if (body.reminders !== undefined && !Array.isArray(body.reminders)) throw new Error("Reminders must be a list.");
  if (body.reminders?.length > 10) throw new Error("An event can have up to 10 reminders.");
  const reminders = (body.reminders || []).map((reminder) => {
    const daysBefore = Number(reminder?.daysBefore ?? 0);
    const time = reminder?.time ?? "08:00";
    const sound = reminder?.sound ?? "chime";
    const snoozeMinutes = Number(reminder?.snoozeMinutes ?? 10);
    if (!Number.isInteger(daysBefore) || daysBefore < 0 || daysBefore > 365) throw new Error("Reminder days must be between 0 and 365.");
    if (!validTime(time)) throw new Error("Enter a valid reminder time.");
    if (!allowedSounds.has(sound)) throw new Error("Choose a supported notification sound.");
    if (!Number.isInteger(snoozeMinutes) || snoozeMinutes < 5 || snoozeMinutes > 240) throw new Error("Snooze duration must be between 5 and 240 minutes.");
    return { daysBefore, time, sound, snoozeMinutes, enabled: reminder?.enabled !== false };
  });
  const category = optionalText(body?.category, 60).trim();
  const title = optionalText(body?.title, 120).trim();
  if (title.length < 1 || !validDate(date) || category.length < 1) throw new Error("Enter an event title, category, and valid event date.");
  if (body.eventTime != null && body.eventTime !== "" && !validTime(body.eventTime)) throw new Error("Enter a valid event time.");
  if (body.sound != null && !allowedSounds.has(body.sound)) throw new Error("Choose a supported notification sound.");
  let image = optionalText(body.image, 2000);
  if (body.image != null && typeof body.image !== "string") throw new Error("Event image must be a URL.");
  if (image) {
    try {
      const url = new URL(image);
      if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) throw new Error();
      image = url.href;
    } catch { throw new Error("Event image must be a valid http:// or https:// URL."); }
  }
  return {
    title, category, personName: optionalText(body.personName, 120).trim(), eventDate: date,
    hasYear: body.hasYear !== false, eventTime: validTime(body.eventTime) ? body.eventTime : null,
    description: optionalText(body.description), location: optionalText(body.location, 300),
    image, notes: optionalText(body.notes),
    recurrenceType: recurrence,
    recurrenceInterval,
    reminders, sound: body.sound ?? "chime",
  };
}

const writeEvent = db.prepare(`
  INSERT INTO events (id, user_id, title, category, person_name, event_date, has_year, event_time, description, location, image, notes, recurrence_type, recurrence_interval, reminders_json, sound)
  VALUES (@id, @userId, @title, @category, @personName, @eventDate, @hasYear, @eventTime, @description, @location, @image, @notes, @recurrenceType, @recurrenceInterval, @reminders, @sound)
`);
const updateEvent = db.prepare(`
  UPDATE events SET title=@title, category=@category, person_name=@personName, event_date=@eventDate, has_year=@hasYear,
  event_time=@eventTime, description=@description, location=@location, image=@image, notes=@notes,
  recurrence_type=@recurrenceType, recurrence_interval=@recurrenceInterval, reminders_json=@reminders, sound=@sound,
  updated_at=CURRENT_TIMESTAMP WHERE id=@id AND user_id=@userId
`);

app.post("/api/events", authenticate, (req, res) => {
  try {
    const event = normalizeEvent(req.body);
    const id = randomUUID();
    writeEvent.run({ ...event, id, userId: req.user.id, hasYear: event.hasYear ? 1 : 0, reminders: JSON.stringify(event.reminders) });
    queueEventReminders(req.user.id, id);
    res.status(201).json(publicEvent(db.prepare("SELECT * FROM events WHERE id = ?").get(id)));
  } catch (error) {
    res.status(400).json({ error: error.message || "Could not save this event." });
  }
});

app.put("/api/events/:id", authenticate, (req, res) => {
  try {
    const event = normalizeEvent(req.body);
    const result = updateEvent.run({ ...event, id: req.params.id, userId: req.user.id, hasYear: event.hasYear ? 1 : 0, reminders: JSON.stringify(event.reminders) });
    if (!result.changes) return res.status(404).json({ error: "Event not found." });
    queueEventReminders(req.user.id, req.params.id);
    res.json(publicEvent(db.prepare("SELECT * FROM events WHERE id = ?").get(req.params.id)));
  } catch (error) {
    res.status(400).json({ error: error.message || "Could not update this event." });
  }
});

app.delete("/api/events/:id", authenticate, (req, res) => {
  const result = db.prepare("DELETE FROM events WHERE id = ? AND user_id = ?").run(req.params.id, req.user.id);
  if (!result.changes) return res.status(404).json({ error: "Event not found." });
  res.status(204).end();
});

app.get("/api/notifications", authenticate, (req, res) => {
  const rows = db.prepare("SELECT id, event_id AS eventId, scheduled_at AS scheduledAt, sent_at AS sentAt, status, title, message, snooze_minutes AS snoozeMinutes FROM notifications WHERE user_id = ? ORDER BY scheduled_at DESC LIMIT 100").all(req.user.id);
  res.json(rows);
});

app.post("/api/notifications/:id/snooze", authenticate, (req, res) => {
  const notification = db.prepare("SELECT snooze_minutes FROM notifications WHERE id=? AND user_id=? AND status='sent'").get(req.params.id, req.user.id);
  if (!notification) return res.status(404).json({ error: "A sent reminder could not be found." });
  const scheduledAt = new Date(Date.now() + notification.snooze_minutes * 60_000).toISOString();
  const result = db.prepare("UPDATE notifications SET status='scheduled', scheduled_at=?, sent_at=NULL WHERE id=? AND user_id=? AND status='sent'").run(scheduledAt, req.params.id, req.user.id);
  if (!result.changes) return res.status(409).json({ error: "This reminder has already been updated." });
  res.json({ id: req.params.id, scheduledAt, status: "scheduled" });
});

app.post("/api/notifications/:id/dismiss", authenticate, (req, res) => {
  const result = db.prepare("UPDATE notifications SET status='dismissed' WHERE id=? AND user_id=? AND status IN ('sent','scheduled')").run(req.params.id, req.user.id);
  if (!result.changes) return res.status(404).json({ error: "Notification not found." });
  res.status(204).end();
});

app.put("/api/profile", authenticate, (req, res) => {
  const name = optionalText(req.body?.name, 80).trim();
  if (name.length < 2) return res.status(400).json({ error: "Name must be at least 2 characters." });
  const timezone = validTimezone(req.body?.timezone || req.user.timezone);
  if (!timezone) return res.status(400).json({ error: "Choose a valid timezone." });
  db.prepare("UPDATE users SET name=?, timezone=? WHERE id=?").run(name, timezone, req.user.id);
  if (timezone !== req.user.timezone) {
    db.prepare("DELETE FROM notifications WHERE user_id=? AND status='scheduled'").run(req.user.id);
    for (const event of db.prepare("SELECT * FROM events WHERE user_id=?").all(req.user.id)) scheduleEvent(event, timezone);
  }
  res.json({ user: selectUser.get(req.user.id) });
});

app.get("/api/categories", authenticate, (req, res) => {
  const saved = db.prepare("SELECT name FROM categories WHERE user_id=? ORDER BY name").all(req.user.id).map((row) => row.name);
  const used = db.prepare("SELECT DISTINCT category AS name FROM events WHERE user_id=? ORDER BY category").all(req.user.id).map((row) => row.name);
  res.json([...new Set([...eventCategories, ...saved, ...used])]);
});

app.post("/api/categories", authenticate, (req, res) => {
  const name = optionalText(req.body?.name, 60).trim();
  if (name.length < 2) return res.status(400).json({ error: "Category names need at least 2 characters." });
  if (eventCategories.has(name)) return res.status(409).json({ error: "That category is already built in." });
  db.prepare("INSERT OR IGNORE INTO categories (id, user_id, name) VALUES (?, ?, ?)").run(randomUUID(), req.user.id, name);
  res.status(201).json({ name });
});

app.get("/api/push/public-key", authenticate, (_req, res) => res.json({ publicKey: vapidPublicKey || null }));

app.post("/api/push/subscribe", authenticate, (req, res) => {
  const subscription = req.body;
  if (!vapidPublicKey) return res.status(503).json({ error: "Push delivery has not been configured on this server." });
  let endpoint;
  try { endpoint = new URL(subscription?.endpoint); } catch { endpoint = null; }
  const allowedPushHost = endpoint && (endpoint.hostname === "fcm.googleapis.com"
    || endpoint.hostname === "push.services.mozilla.com"
    || endpoint.hostname.endsWith(".push.services.mozilla.com")
    || endpoint.hostname === "web.push.apple.com"
    || endpoint.hostname.endsWith(".push.apple.com"));
  if (!endpoint || subscription.endpoint.length > 2000 || endpoint.protocol !== "https:" || endpoint.port || !allowedPushHost
      || typeof subscription.keys?.p256dh !== "string" || subscription.keys.p256dh.length > 500
      || typeof subscription.keys?.auth !== "string" || subscription.keys.auth.length > 500) {
    return res.status(400).json({ error: "Invalid browser push subscription." });
  }
  db.prepare(`INSERT INTO push_subscriptions (id, user_id, endpoint, subscription_json) VALUES (?, ?, ?, ?)
    ON CONFLICT(endpoint) DO UPDATE SET user_id=excluded.user_id, subscription_json=excluded.subscription_json`)
    .run(randomUUID(), req.user.id, subscription.endpoint, JSON.stringify(subscription));
  res.status(201).json({ subscribed: true });
});

app.delete("/api/push/subscribe", authenticate, (req, res) => {
  const endpoint = optionalText(req.body?.endpoint, 2000);
  db.prepare("DELETE FROM push_subscriptions WHERE user_id=? AND endpoint=?").run(req.user.id, endpoint);
  res.status(204).end();
});

app.use("/api", (_req, res) => res.status(404).json({ error: "API endpoint not found." }));
app.use((error, _req, res, _next) => {
  console.error(error);
  res.status(500).json({ error: "Something went wrong. Please try again." });
});

const here = path.dirname(fileURLToPath(import.meta.url));
const webDist = path.resolve(here, "../dist");
if (existsSync(webDist)) {
  app.use(express.static(webDist));
  app.get(/.*/, (_req, res) => res.sendFile(path.join(webDist, "index.html")));
}

  function validTimezone(value) {
    if (value === undefined || value === null || value === "") return "UTC";
    if (typeof value !== "string" || value.length > 100) return null;
    try { new Intl.DateTimeFormat("en-US", { timeZone: value }); return value; }
    catch { return null; }
  }

  function scheduleEvent(event, timezone) {
    const reminders = JSON.parse(event.reminders_json);
    const insert = db.prepare(`INSERT OR IGNORE INTO notifications (id, user_id, event_id, reminder_index, original_scheduled_at, scheduled_at, title, message, snooze_minutes)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    const alreadyScheduled = db.prepare("SELECT 1 FROM notifications WHERE event_id=? AND reminder_index=? AND original_scheduled_at=?");
    const write = db.transaction(() => {
      for (const [index, reminder] of reminders.entries()) {
        if (!reminder.enabled) continue;
        for (const occurrence of occurrenceKeys(event, 370)) {
          const [year, month, day] = occurrence.split("-").map(Number);
          const eventDay = new Date(Date.UTC(year, month - 1, day - Math.min(365, Math.max(0, Number(reminder.daysBefore) || 0)), 12));
          const remindDate = `${eventDay.getUTCFullYear()}-${String(eventDay.getUTCMonth() + 1).padStart(2, "0")}-${String(eventDay.getUTCDate()).padStart(2, "0")}`;
          const scheduled = localTimeAsUtc(remindDate, validTime(reminder.time) ? reminder.time : "08:00", timezone);
          if (scheduled.getTime() < Date.now()) continue;
          const scheduledAt = scheduled.toISOString();
          if (alreadyScheduled.get(event.id, index, scheduledAt)) continue;
          const id = randomBytes(16).toString("hex");
          const message = reminder.daysBefore ? `${event.title} is coming up in ${reminder.daysBefore} day${reminder.daysBefore === 1 ? "" : "s"}.` : `${event.title} is today. Make it a moment!`;
          insert.run(id, event.user_id, event.id, index, scheduledAt, scheduledAt, event.title, message, Math.min(240, Math.max(5, Number(reminder.snoozeMinutes) || 10)));
        }
      }
    });
    write();
  }

  function queueEventReminders(userId, eventId) {
    const event = db.prepare("SELECT * FROM events WHERE id=? AND user_id=?").get(eventId, userId);
    if (!event) return;
    db.prepare("DELETE FROM notifications WHERE event_id=? AND status='scheduled'").run(eventId);
    const user = db.prepare("SELECT timezone FROM users WHERE id=?").get(userId);
    scheduleEvent(event, user?.timezone || "UTC");
  }

  function refreshReminderSchedules() {
    const users = db.prepare("SELECT id, timezone FROM users").all();
    const getEvents = db.prepare("SELECT * FROM events WHERE user_id=?");
    for (const user of users) {
      for (const event of getEvents.all(user.id)) scheduleEvent(event, user.timezone);
    }
  }

  async function deliverDueReminders() {
    const due = db.prepare("SELECT * FROM notifications WHERE status='scheduled' AND scheduled_at<=? ORDER BY scheduled_at LIMIT 100").all(new Date().toISOString());
    const subscriptions = db.prepare("SELECT endpoint, subscription_json FROM push_subscriptions WHERE user_id=?");
    const mark = db.prepare("UPDATE notifications SET status=?, sent_at=? WHERE id=? AND status='scheduled'");
    const removeSubscription = db.prepare("DELETE FROM push_subscriptions WHERE endpoint=?");
    for (const notice of due) {
      let failed = false;
      if (vapidPublicKey) {
        for (const subscription of subscriptions.all(notice.user_id)) {
          try {
            await webpush.sendNotification(JSON.parse(subscription.subscription_json), JSON.stringify({
              title: notice.title, body: notice.message, icon: "/icon.svg", tag: notice.id, data: { eventId: notice.event_id },
            }));
          } catch (error) {
            if (error.statusCode === 404 || error.statusCode === 410) removeSubscription.run(subscription.endpoint);
            else { failed = true; console.error("Could not deliver a push reminder:", error.message); }
          }
        }
      }
      mark.run(failed ? "failed" : "sent", new Date().toISOString(), notice.id);
    }
  }

  async function runScheduler() {
    refreshReminderSchedules();
    await deliverDueReminders();
  }

app.listen(port, () => {
  if (!process.env.JWT_SECRET) console.warn("Using development-only JWT secret. Set JWT_SECRET before deployment.");
  console.log(`LifeRemind API listening on http://localhost:${port}`);
    void runScheduler().catch((error) => console.error("Reminder scheduler failed:", error));
    const scheduler = setInterval(() => {
      void runScheduler().catch((error) => console.error("Reminder scheduler failed:", error));
    }, 30_000);
    scheduler.unref();
});
