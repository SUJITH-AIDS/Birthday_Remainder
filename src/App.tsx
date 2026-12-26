import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import {
  AlarmClock, ArrowDownToLine, ArrowRight, Bell, Cake, CalendarDays, Check,
  ChevronDown, ChevronLeft, ChevronRight, CircleHelp, Clock3, CloudSun, Heart,
  History, Home, LogOut, MapPin, Menu, Moon, MoreHorizontal, Pencil, Plus, Search,
  Settings, Share2, Sparkles, Sun, Trash2, Upload, UserRound, Users, X,
} from "lucide-react";

type Reminder = { daysBefore: number; time: string; sound: string; snoozeMinutes?: number; enabled: boolean };
type EventItem = {
  id: string; title: string; category: string; personName: string; eventDate: string; hasYear: boolean;
  eventTime: string | null; description: string; location: string; image: string; notes: string;
  recurrenceType: string; recurrenceInterval: number; reminders: Reminder[]; sound: string;
};
type User = { id: string; name: string; email: string; timezone?: string };
type Notice = { id: string; eventId: string; scheduledAt: string; sentAt: string | null; status: string; title: string; message: string; snoozeMinutes: number };
type View = "Dashboard" | "All events" | "Birthdays" | "Anniversaries" | "Calendar" | "Upcoming" | "Categories" | "Notifications" | "History" | "Settings" | "Profile";

const categories = [
  "Birthday", "Marriage Anniversary", "Engagement Anniversary", "Relationship Anniversary",
  "First Meeting Anniversary", "First Date Anniversary", "Wedding Anniversary", "Family Functions",
  "Festivals", "Work Anniversary", "Joining Date", "Graduation Day", "Exam Dates",
  "Housewarming", "Special Occasions", "Custom Events",
];
const navGroups: { label: string; items: { name: View; icon: typeof Home }[] }[] = [
  { label: "Workspace", items: [{ name: "Dashboard", icon: Home }, { name: "All events", icon: CalendarDays }, { name: "Calendar", icon: CalendarDays }, { name: "Upcoming", icon: Clock3 }] },
  { label: "Collections", items: [{ name: "Birthdays", icon: Cake }, { name: "Anniversaries", icon: Heart }, { name: "Categories", icon: Users }] },
  { label: "Your space", items: [{ name: "Notifications", icon: Bell }, { name: "History", icon: History }, { name: "Settings", icon: Settings }, { name: "Profile", icon: UserRound }] },
];
const categoryColors: Record<string, string> = {
  Birthday: "rose", "Marriage Anniversary": "violet", "Engagement Anniversary": "violet",
  "Relationship Anniversary": "pink", "First Meeting Anniversary": "pink", "First Date Anniversary": "pink",
  "Wedding Anniversary": "violet", "Family Functions": "amber", Festivals: "blue",
  "Work Anniversary": "teal", "Joining Date": "teal", "Graduation Day": "indigo",
  "Exam Dates": "orange", Housewarming: "green", "Special Occasions": "purple", "Custom Events": "slate",
};
const emptyEvent: Omit<EventItem, "id"> = {
  title: "", category: "Birthday", personName: "", eventDate: "", hasYear: false, eventTime: null,
  description: "", location: "", image: "", notes: "", recurrenceType: "yearly",
  recurrenceInterval: 1, reminders: [{ daysBefore: 1, time: "08:00", sound: "chime", enabled: true }], sound: "chime",
};

class ApiError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

async function request<T>(path: string, token: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`/api${path}`, {
    ...init,
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}), ...init?.headers },
  });
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw new ApiError(body.error || `Request failed (${response.status}).`, response.status);
  }
  if (response.status === 204) return undefined as T;
  return response.json();
}

function dayOnly(date: string): Date {
  const [year, month, day] = date.split("-").map(Number);
  return new Date(year, month - 1, day, 12);
}
function dateKey(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}
function occurrenceDate(event: EventItem, now = new Date()): Date | null {
  const original = dayOnly(event.eventDate);
  if (event.recurrenceType === "once") return original >= new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12) ? original : null;
  if (event.recurrenceType === "yearly") {
    for (let offset = 0; offset < 9; offset += 1) {
      const year = now.getFullYear() + offset;
      const candidate = new Date(year, original.getMonth(), original.getDate(), 12);
      if (candidate.getMonth() !== original.getMonth()) candidate.setDate(0);
      if (candidate >= new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12)) return candidate;
    }
    return null;
  }
  const base = new Date(original);
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12);
  if (base >= today) return base;
  const amount = Math.max(1, event.recurrenceInterval || 1);
  if (event.recurrenceType === "daily" || event.recurrenceType === "weekly") {
    const step = amount * (event.recurrenceType === "weekly" ? 7 : 1);
    const elapsed = Math.ceil((today.getTime() - base.getTime()) / 86400000);
    base.setDate(base.getDate() + Math.ceil(elapsed / step) * step);
    return base;
  }
  if (event.recurrenceType === "monthly" || event.recurrenceType === "custom") {
    const months = (today.getFullYear() - base.getFullYear()) * 12 + today.getMonth() - base.getMonth();
    let intervalCount = Math.ceil(Math.max(0, months) / amount);
    const candidateForInterval = () => {
      const monthIndex = base.getFullYear() * 12 + base.getMonth() + intervalCount * amount;
      const year = Math.floor(monthIndex / 12);
      const month = monthIndex % 12;
      return new Date(year, month, Math.min(base.getDate(), new Date(year, month + 1, 0).getDate()), 12);
    };
    let candidate = candidateForInterval();
    if (candidate < today) { intervalCount += 1; candidate = candidateForInterval(); }
    return candidate;
  }
  return base;
}
function daysUntil(event: EventItem, now = new Date()): number | null {
  const date = occurrenceDate(event, now);
  return date ? Math.round((date.getTime() - new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12).getTime()) / 86400000) : null;
}
function eventOccursOn(event: EventItem, date: Date): boolean {
  const original = dayOnly(event.eventDate);
  const selected = dateKey(date);
  if (event.recurrenceType === "once") return selected === event.eventDate;
  const elapsed = Math.round((date.getTime() - original.getTime()) / 86400000);
  if (elapsed < 0) return false;
  if (event.recurrenceType === "yearly") {
    const lastDay = new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate();
    return date.getMonth() === original.getMonth() && date.getDate() === Math.min(original.getDate(), lastDay);
  }
  if (event.recurrenceType === "daily" || event.recurrenceType === "weekly") {
    const interval = Math.max(1, event.recurrenceInterval || 1) * (event.recurrenceType === "weekly" ? 7 : 1);
    return elapsed % interval === 0;
  }
  const monthDifference = (date.getFullYear() - original.getFullYear()) * 12 + date.getMonth() - original.getMonth();
  const interval = Math.max(1, event.recurrenceInterval || 1);
  const lastDay = new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate();
  return monthDifference >= 0 && monthDifference % interval === 0 && date.getDate() === Math.min(original.getDate(), lastDay);
}
function formatDate(date: string, withYear = true): string {
  return dayOnly(date).toLocaleDateString(undefined, { month: "long", day: "numeric", ...(withYear ? { year: "numeric" } : {}) });
}
function prettyCategory(category: string): string {
  return category.replace(" Anniversary", "");
}
function initials(name: string): string {
  return (name || "?").trim().split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase();
}
function ordinal(value: number): string {
  const suffix = value % 100 >= 11 && value % 100 <= 13 ? "th" : ({ 1: "st", 2: "nd", 3: "rd" } as Record<number, string>)[value % 10] || "th";
  return `${value}${suffix}`;
}
function downloadFile(filename: string, data: string, type: string): void {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([data], { type }));
  link.download = filename;
  link.click();
  URL.revokeObjectURL(link.href);
}
function icsEscape(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/,/g, "\\,").replace(/;/g, "\\;").replace(/\n/g, "\\n");
}
function eventIcs(event: EventItem, timezone: string): string {
  const next = occurrenceDate(event);
  const date = next ? dateKey(next) : event.eventDate;
  const dtstart = date.replaceAll("-", "");
  const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const start = event.eventTime ? `DTSTART;TZID=${timezone}:${dtstart}T${event.eventTime.replace(":", "")}00` : `DTSTART;VALUE=DATE:${dtstart}`;
  const frequency = { yearly: "YEARLY", monthly: "MONTHLY", weekly: "WEEKLY", daily: "DAILY", custom: "MONTHLY" }[event.recurrenceType];
  const interval = event.recurrenceType === "custom" || event.recurrenceType !== "yearly" ? event.recurrenceInterval : 1;
  const rule = event.recurrenceType === "once" ? "" : `RRULE:FREQ=${frequency};INTERVAL=${interval}\r\n`;
  return `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//LifeRemind//Events//EN\r\nBEGIN:VEVENT\r\nUID:${event.id}@liferemind\r\nDTSTAMP:${stamp}\r\n${start}\r\nSUMMARY:${icsEscape(event.title)}\r\nDESCRIPTION:${icsEscape(event.description || event.notes || "")}\r\n${rule}END:VEVENT\r\nEND:VCALENDAR\r\n`;
}

function App() {
  const [token, setToken] = useState(() => localStorage.getItem("liferemind_token") || "");
  const [user, setUser] = useState<User | null>(null);
  const [events, setEvents] = useState<EventItem[]>([]);
  const [userCategories, setUserCategories] = useState<string[]>(categories);
  const [notices, setNotices] = useState<Notice[]>([]);
  const [view, setView] = useState<View>("Dashboard");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [toast, setToast] = useState("");
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("All categories");
  const [modal, setModal] = useState<"event" | "wish" | "none">("none");
  const [editing, setEditing] = useState<EventItem | null>(null);
  const [authRegister, setAuthRegister] = useState(false);
  const [authBusy, setAuthBusy] = useState(false);
  const [month, setMonth] = useState(() => new Date(new Date().getFullYear(), new Date().getMonth(), 1));
  const [selectedDate, setSelectedDate] = useState(() => dateKey(new Date()));
  const [mobileMenu, setMobileMenu] = useState(false);
  const [darkMode, setDarkMode] = useState(() => localStorage.getItem("liferemind_theme") === "dark");
  const [customCategory, setCustomCategory] = useState("");
  const [defaultCategory, setDefaultCategory] = useState("Birthday");
  const [wishEvent, setWishEvent] = useState<EventItem | null>(null);
  const [wishText, setWishText] = useState("");
  const seenNotices = useRef(new Set<string>());
  const pushEnabled = useRef(false);

  const loadData = async (authToken: string) => {
    const [loadedEvents, loadedNotices, loadedCategories] = await Promise.all([
      request<EventItem[]>("/events", authToken),
      request<Notice[]>("/notifications", authToken),
      request<string[]>("/categories", authToken),
    ]);
    setEvents(loadedEvents);
    setNotices(loadedNotices);
    setUserCategories(loadedCategories);
  };
  useEffect(() => {
    if (!token) { setLoading(false); return; }
    let active = true;
    Promise.all([request<{ user: User }>("/auth/me", token), request<EventItem[]>("/events", token), request<Notice[]>("/notifications", token), request<string[]>("/categories", token)])
      .then(([me, loadedEvents, loadedNotices, loadedCategories]) => {
        if (!active) return;
        setUser(me.user); setEvents(loadedEvents); setNotices(loadedNotices); setUserCategories(loadedCategories); setError("");
        seenNotices.current = new Set(loadedNotices.filter((notice) => notice.sentAt).map((notice) => `${notice.id}:${notice.sentAt}`));
      })
      .catch((reason) => {
        if (!active) return;
        if (reason instanceof ApiError && reason.status === 401) {
          localStorage.removeItem("liferemind_token"); setToken(""); setUser(null);
        } else setError(reason instanceof Error ? reason.message : "Could not load your LifeRemind data.");
      })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [token]);
  useEffect(() => {
    if (!token || !user) return;
    let active = true;
    const poll = async () => {
      try {
        const latest = await request<Notice[]>("/notifications", token);
        if (!active) return;
        const newNotices = latest.filter((notice) => notice.status === "sent" && notice.sentAt && !seenNotices.current.has(`${notice.id}:${notice.sentAt}`));
        latest.filter((notice) => notice.sentAt).forEach((notice) => seenNotices.current.add(`${notice.id}:${notice.sentAt}`));
        setNotices(latest);
        if (!pushEnabled.current && "Notification" in window && Notification.permission === "granted") {
          for (const notice of newNotices) new Notification(notice.title, { body: notice.message, icon: "/icon.svg", tag: notice.id });
        }
      } catch (reason) {
        if (active) setError(reason instanceof Error ? reason.message : "Could not refresh reminders.");
      }
    };
    const timer = window.setInterval(() => void poll(), 30_000);
    return () => { active = false; window.clearInterval(timer); };
  }, [token, user]);
  useEffect(() => {
    document.documentElement.dataset.theme = darkMode ? "dark" : "light";
    localStorage.setItem("liferemind_theme", darkMode ? "dark" : "light");
  }, [darkMode]);
  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(""), 3000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const orderedEvents = useMemo(() => events
    .map((event) => ({ event, days: daysUntil(event) }))
    .filter((entry) => entry.days !== null)
    .sort((a, b) => (a.days ?? Infinity) - (b.days ?? Infinity))
    .map((entry) => entry.event), [events]);
  const filteredEvents = useMemo(() => {
    const query = search.trim().toLowerCase();
    return orderedEvents.filter((event) => (filter === "All categories" || event.category === filter)
      && (!query || `${event.title} ${event.personName} ${event.category} ${event.description}`.toLowerCase().includes(query)));
  }, [orderedEvents, filter, search]);
  const birthdays = orderedEvents.filter((event) => event.category === "Birthday");
  const anniversaries = orderedEvents.filter((event) => event.category.toLowerCase().includes("anniversary"));

  async function submitAuth(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setError(""); setAuthBusy(true);
    const form = new FormData(event.currentTarget);
    const body = Object.fromEntries(form.entries());
    try {
      const result = await request<{ token: string; user: User }>(`/auth/${authRegister ? "register" : "login"}`, "", { method: "POST", body: JSON.stringify({ ...body, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone }) });
      localStorage.setItem("liferemind_token", result.token); setToken(result.token); setUser(result.user); setLoading(true);
      setToast(authRegister ? "Your LifeRemind account is ready!" : "Welcome back!");
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Could not sign in."); }
    finally { setAuthBusy(false); }
  }
  async function saveEvent(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!token) return;
    const form = new FormData(event.currentTarget);
    const body = Object.fromEntries(form.entries()) as Record<string, FormDataEntryValue>;
    const reminders = String(body.reminderDays || "").split(",").map((n) => Number(n.trim())).filter(Number.isFinite).map((daysBefore) => ({
      daysBefore: Math.max(0, Math.min(365, daysBefore)), time: String(body.reminderTime || "08:00"), sound: String(body.sound || "chime"), enabled: true,
      snoozeMinutes: Number(body.snoozeMinutes || 10),
    }));
    const payload = {
      title: String(body.title).trim(), category: String(body.category),
      personName: String(body.personName || "").trim(), eventDate: String(body.eventDate),
      hasYear: body.hasYear === "on", eventTime: body.eventTime ? String(body.eventTime) : null,
      description: String(body.description || ""), location: String(body.location || ""),
      image: String(body.image || ""), notes: String(body.notes || ""),
      recurrenceType: String(body.recurrenceType || "yearly"),
      recurrenceInterval: Number(body.recurrenceInterval || 1), reminders, sound: String(body.sound || "chime"),
    };
    try {
      if (editing) await request(`/events/${editing.id}`, token, { method: "PUT", body: JSON.stringify(payload) });
      else await request("/events", token, { method: "POST", body: JSON.stringify(payload) });
      await loadData(token); setModal("none"); setEditing(null); setToast(editing ? "Event updated." : "Event added to your calendar.");
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Could not save event."); }
  }
  async function removeEvent(event: EventItem) {
    if (!window.confirm(`Delete “${event.title}”? This cannot be undone.`)) return;
    try {
      await request(`/events/${event.id}`, token, { method: "DELETE" });
      setEvents((current) => current.filter((item) => item.id !== event.id)); setToast("Event deleted.");
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Could not delete event."); }
  }
  async function dismissNotice(notice: Notice) {
    try {
      await request(`/notifications/${notice.id}/dismiss`, token, { method: "POST" });
      setNotices((current) => current.map((item) => item.id === notice.id ? { ...item, status: "dismissed" } : item));
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Could not dismiss notification."); }
  }
  async function snoozeNotice(notice: Notice) {
    try {
      const result = await request<{ scheduledAt: string }>("/notifications/" + notice.id + "/snooze", token, { method: "POST" });
      setNotices((current) => current.map((item) => item.id === notice.id ? { ...item, scheduledAt: result.scheduledAt, sentAt: null, status: "scheduled" } : item));
      setToast(`Reminder snoozed for ${notice.snoozeMinutes} minutes.`);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Could not snooze reminder."); }
  }
  async function updateName(form: FormEvent<HTMLFormElement>) {
    form.preventDefault();
    const name = new FormData(form.currentTarget).get("name");
    try {
      const result = await request<{ user: User }>("/profile", token, { method: "PUT", body: JSON.stringify({ name, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone }) });
      setUser(result.user); setToast("Profile updated.");
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Could not update profile."); }
  }
  function signOut() {
    localStorage.removeItem("liferemind_token"); setToken(""); setUser(null); setEvents([]); setNotices([]);
  }
  function startCreate(date?: string) {
    setEditing(null); setError("");
    setDefaultCategory("Birthday");
    setSelectedDate(date || selectedDate);
    setModal("event");
  }
  function startCreateWithCategory(category: string) {
    setEditing(null); setError(""); setDefaultCategory(category); setSelectedDate(selectedDate); setModal("event");
  }
  function startEdit(event: EventItem) {
    setEditing(event); setError(""); setModal("event");
  }
  function exportEvents() {
    downloadFile("liferemind-backup.json", JSON.stringify({ version: 1, exportedAt: new Date().toISOString(), events }, null, 2), "application/json");
  }
  async function importEvents(file?: File) {
    if (!file) return;
    try {
      const contents: unknown = JSON.parse(await file.text());
      const imported = Array.isArray(contents) ? contents : (contents as { events?: unknown })?.events;
      if (!Array.isArray(imported) || imported.length > 500) throw new Error("Choose a LifeRemind backup with up to 500 events.");
      for (const raw of imported) {
        const { id: _id, ...payload } = raw as EventItem;
        void _id;
        await request("/events", token, { method: "POST", body: JSON.stringify(payload) });
      }
      await loadData(token); setToast(`Imported ${imported.length} event${imported.length === 1 ? "" : "s"}.`);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Could not import this file."); }
  }
  async function enableNotifications() {
    if (!("Notification" in window)) { setError("This browser does not support notifications."); return; }
    const permission = await Notification.requestPermission();
    if (permission === "granted") {
      try {
        const { publicKey } = await request<{ publicKey: string | null }>("/push/public-key", token);
        if (publicKey && "serviceWorker" in navigator && "PushManager" in window) {
          const registration = await navigator.serviceWorker.ready;
          const currentSubscription = await registration.pushManager.getSubscription();
          const encodedKey = publicKey.replace(/-/g, "+").replace(/_/g, "/");
          const paddedKey = encodedKey.padEnd(encodedKey.length + ((4 - encodedKey.length % 4) % 4), "=");
          const subscription = currentSubscription || await registration.pushManager.subscribe({
            userVisibleOnly: true,
            applicationServerKey: Uint8Array.from(atob(paddedKey), (char) => char.charCodeAt(0)),
          });
          await request("/push/subscribe", token, { method: "POST", body: JSON.stringify(subscription) });
          pushEnabled.current = true;
          setToast("Browser push reminders are enabled.");
        } else {
          new Notification("LifeRemind is ready", { body: "We'll let you know when a reminder is due while this app is open.", icon: "/icon.svg" });
          setToast("Browser alerts enabled. Background push needs server setup.");
        }
      } catch (reason) { setError(reason instanceof Error ? reason.message : "Could not enable push reminders."); }
    } else setError("Notification permission was not granted.");
  }
  function previewSound(sound: string) {
    try {
      const context = new AudioContext();
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      oscillator.type = sound === "soft" ? "sine" : sound === "bell" ? "triangle" : "sine";
      oscillator.frequency.value = sound === "bell" ? 880 : sound === "soft" ? 440 : 660;
      gain.gain.setValueAtTime(0.001, context.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.14, context.currentTime + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, context.currentTime + 0.55);
      oscillator.connect(gain); gain.connect(context.destination); oscillator.start(); oscillator.stop(context.currentTime + 0.56);
      oscillator.onended = () => void context.close();
    } catch { setError("Audio preview is unavailable in this browser."); }
  }
  function buildWish(event: EventItem) {
    const name = event.personName || event.title.split(/\s+/)[0];
    setWishEvent(event);
    setWishText(`Happy ${prettyCategory(event.category)}${event.category === "Birthday" ? "" : ""}, ${name}! 🎉 Wishing you a day filled with love, laughter, and all the things that make you happiest. So grateful to celebrate you! 💜`);
    setModal("wish");
  }
  function shareWish() {
    if (!wishEvent) return;
    window.open(`https://wa.me/?text=${encodeURIComponent(wishText)}`, "_blank", "noopener,noreferrer");
  }
  async function addCustomCategory() {
    const value = customCategory.trim();
    if (!value) return;
    try {
      await request("/categories", token, { method: "POST", body: JSON.stringify({ name: value }) });
      setUserCategories((current) => [...new Set([...current, value])]);
      setFilter(value); setCustomCategory(""); setToast(`“${value}” is ready for your events.`); startCreateWithCategory(value);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Could not create category."); }
  }

  if (loading) return <div className="loading-screen"><div className="brand-mark"><Heart size={20} fill="currentColor" /></div><span>Getting your moments in order…</span></div>;
  if (!token || !user) return <main className="auth-page">
    <div className="auth-story">
      <a className="brand" href="#" onClick={(event) => event.preventDefault()}><span className="brand-mark"><Heart size={20} fill="currentColor" /></span> LifeRemind</a>
      <div className="auth-copy">
        <div className="eyebrow"><Sparkles size={14} /> A little more thoughtful, every day</div>
        <h1>Remember the<br /><em>moments that matter.</em></h1>
        <p>Every birthday, anniversary, and “we should celebrate that” — right where you need it.</p>
        <div className="auth-pills"><span><Cake size={15} /> Birthdays</span><span><Heart size={15} /> Anniversaries</span><span><CalendarDays size={15} /> Every little thing</span></div>
      </div>
      <div className="auth-note"><span className="note-heart">♡</span><div><strong>Good things are worth remembering.</strong><small>Make space for the people you love.</small></div></div>
      <div className="auth-orbit orbit-one" /><div className="auth-orbit orbit-two" />
    </div>
    <div className="auth-panel">
      <div className="auth-card">
        <div className="mobile-brand"><span className="brand-mark"><Heart size={20} fill="currentColor" /></span> LifeRemind</div>
        <p className="auth-kicker">{authRegister ? "YOUR NEXT CHAPTER" : "WELCOME BACK"}</p>
        <h2>{authRegister ? "Create your account" : "Sign in to your space"}</h2>
        <p className="muted">{authRegister ? "Your important dates, all in one gentle place." : "Your moments are right where you left them."}</p>
        <form className="auth-form" onSubmit={submitAuth}>
          {authRegister && <label>Your name<input name="name" required minLength={2} placeholder="What should we call you?" autoComplete="name" /></label>}
          <label>Email address<input name="email" type="email" required placeholder="you@example.com" autoComplete="email" /></label>
          <label>Password<input name="password" type="password" required minLength={authRegister ? 10 : 1} placeholder={authRegister ? "At least 10 characters" : "Your password"} autoComplete={authRegister ? "new-password" : "current-password"} /></label>
          {error && <div className="inline-error">{error}</div>}
          <button className="button primary wide" disabled={authBusy}>{authBusy ? "One moment…" : authRegister ? "Create my account" : "Sign in"} <ArrowRight size={16} /></button>
        </form>
        <p className="auth-switch">{authRegister ? "Already have an account?" : "New to LifeRemind?"} <button onClick={() => { setError(""); setAuthRegister(!authRegister); }}>{authRegister ? "Sign in" : "Create an account"}</button></p>
        <div className="privacy-note"><Heart size={14} /> Your dates are private and just for you.</div>
      </div>
    </div>
  </main>;

  const today = new Date();
  const todayEvents = orderedEvents.filter((event) => daysUntil(event) === 0);
  const tomorrowEvents = orderedEvents.filter((event) => daysUntil(event) === 1);
  const monthEvents = events.filter((event) => Array.from({ length: new Date(today.getFullYear(), today.getMonth() + 1, 0).getDate() }, (_, index) =>
    eventOccursOn(event, new Date(today.getFullYear(), today.getMonth(), index + 1, 12)),
  ).some(Boolean));
  const weekEvents = orderedEvents.filter((event) => (daysUntil(event) ?? 99) <= 7);
  const currentList = view === "Birthdays" ? birthdays : view === "Anniversaries" ? anniversaries : filteredEvents;
  const pageTitle = view === "Dashboard" ? "A little joy, coming up." : view === "All events" ? "All your moments" : view;

  return <div className="app-shell">
    <aside className={`sidebar ${mobileMenu ? "sidebar-open" : ""}`}>
      <a className="brand" href="#" onClick={(event) => event.preventDefault()}><span className="brand-mark"><Heart size={20} fill="currentColor" /></span><span>LifeRemind</span></a>
      <div className="workspace-switch"><span className="workspace-avatar">{initials(user.name)}</span><span className="workspace-copy"><strong>{user.name}</strong><small>Personal space</small></span><ChevronDown size={15} /></div>
      <nav className="side-nav">
        {navGroups.map((group) => <div className="nav-group" key={group.label}>
          <div className="nav-label">{group.label}</div>
          {group.items.map(({ name, icon: Icon }) => <button key={name} className={`nav-item ${view === name ? "active" : ""}`} onClick={() => { setView(name); setMobileMenu(false); }}>
            <Icon size={17} strokeWidth={view === name ? 2.2 : 1.8} /><span>{name}</span>{name === "Notifications" && notices.filter((item) => item.status === "sent").length > 0 && <span className="nav-count">{notices.filter((item) => item.status === "sent").length}</span>}
          </button>)}
        </div>)}
      </nav>
      <div className="sidebar-bottom">
        <div className="soft-reminder"><div className="soft-icon"><Sparkles size={15} /></div><strong>Make it a moment.</strong><p>A reminder is just the beginning. Add a note or share a wish.</p><button onClick={() => startCreate()}>Add an event <ArrowRight size={13} /></button></div>
        <button className="profile-shortcut" onClick={() => setView("Profile")}><span className="workspace-avatar small">{initials(user.name)}</span><span><strong>{user.name}</strong><small>{user.email}</small></span><MoreHorizontal size={17} /></button>
      </div>
    </aside>
    {mobileMenu && <button className="mobile-scrim" aria-label="Close menu" onClick={() => setMobileMenu(false)} />}
    <main className="main-area">
      <header className="topbar">
        <div className="topbar-left"><button className="icon-button mobile-menu-button" aria-label="Open menu" onClick={() => setMobileMenu(true)}><Menu size={19} /></button><span className="breadcrumb">Your space <ChevronRight size={14} /> <strong>{view}</strong></span></div>
        <div className="topbar-right">
          <label className="searchbox"><Search size={16} /><input placeholder="Find a moment…" value={search} onChange={(event) => setSearch(event.target.value)} /><kbd>⌘ K</kbd></label>
          <button className="icon-button theme-toggle" title={darkMode ? "Switch to light mode" : "Switch to dark mode"} onClick={() => setDarkMode(!darkMode)}>{darkMode ? <Sun size={18} /> : <Moon size={18} />}</button>
          <button className="icon-button notification-button" aria-label="Notifications" onClick={() => setView("Notifications")}><Bell size={18} />{notices.some((item) => item.status === "sent") && <i />}</button>
          <button className="button primary top-add" onClick={() => startCreate()}><Plus size={16} /> Add event</button>
        </div>
      </header>
      <div className="page-content">
        {error && <div className="global-error"><span>{error}</span><button aria-label="Dismiss error" onClick={() => setError("")}><X size={15} /></button></div>}
        {view === "Dashboard" && <Dashboard
          user={user} today={today} todayEvents={todayEvents} tomorrowEvents={tomorrowEvents} monthEvents={monthEvents} weekEvents={weekEvents} orderedEvents={orderedEvents}
          birthdays={birthdays} anniversaries={anniversaries} onAdd={() => startCreate()} onEdit={startEdit}
          onWish={buildWish} onView={setView} events={events}
        />}
        {(view === "All events" || view === "Birthdays" || view === "Anniversaries" || view === "Upcoming") && <section>
          <div className="page-heading row-heading"><div><div className="eyebrow">{view === "Birthdays" ? "THE PEOPLE YOU CELEBRATE" : view === "Anniversaries" ? "LOVE, MILESTONES & MEMORIES" : view === "Upcoming" ? "AROUND THE CORNER" : "YOUR PERSONAL COLLECTION"}</div><h1>{pageTitle}</h1><p>{view === "Birthdays" ? "Never miss a chance to make someone feel special." : view === "Anniversaries" ? "The dates that tell your story, year after year." : "The good things you never want to forget."}</p></div><button className="button primary" onClick={() => startCreate()}><Plus size={16} /> New event</button></div>
          <div className="collection-strip"><div><span className="strip-icon lilac"><CalendarDays size={17} /></span><span><small>Saved moments</small><strong>{events.length} {events.length === 1 ? "event" : "events"}</strong></span></div><div><span className="strip-icon peach"><Cake size={17} /></span><span><small>Birthday countdowns</small><strong>{birthdays.length} to celebrate</strong></span></div><div><span className="strip-icon mint"><Heart size={17} /></span><span><small>Next on the calendar</small><strong>{orderedEvents[0] ? `${daysUntil(orderedEvents[0]) === 0 ? "Today" : `${daysUntil(orderedEvents[0])} days`} · ${orderedEvents[0].title}` : "Nothing scheduled yet"}</strong></span></div></div>
          {view === "All events" &&           <div className="filter-row"><div className="filter-pills"><button className={filter === "All categories" ? "selected" : ""} onClick={() => setFilter("All categories")}>Everything <span>{events.length}</span></button>{categories.slice(0, 6).map((category) => <button key={category} className={filter === category ? "selected" : ""} onClick={() => setFilter(filter === category ? "All categories" : category)}>{category}</button>)}</div><label className="select-wrap"><span>Category</span><select value={filter} onChange={(event) => setFilter(event.target.value)}><option>All categories</option>{[...new Set([...userCategories, ...events.map((item) => item.category)])].map((item) => <option key={item}>{item}</option>)}</select><ChevronDown size={14} /></label></div>}
          <div className="event-grid">{currentList.map((event) => <EventCard key={event.id} event={event} onEdit={startEdit} onDelete={removeEvent} onWish={buildWish} />)}</div>
          {currentList.length === 0 && <EmptyState title={search ? "No moments match your search." : view === "Birthdays" ? "No birthdays on the calendar yet." : view === "Anniversaries" ? "Your milestones start here." : "Your calendar is full of possibilities."} text={search ? "Try a different name or category." : "Add a date worth remembering and we’ll help you look forward to it."} onAdd={() => startCreate()} />}
        </section>}
        {view === "Calendar" && <CalendarView events={events} month={month} selectedDate={selectedDate} onMonth={setMonth} onSelect={setSelectedDate} onAdd={startCreate} onEdit={startEdit} onDelete={removeEvent} />}
        {view === "Categories" && <section>
          <div className="page-heading"><div className="eyebrow">YOUR MOMENTS, YOUR WAY</div><h1>Every reason to celebrate.</h1><p>Browse by the things that make your calendar feel like yours.</p></div>
          <div className="category-grid">{[...new Set([...userCategories, ...events.map((event) => event.category)])].map((category) => {
            const count = events.filter((event) => event.category === category).length;
            return <button className="category-card" key={category} onClick={() => { setFilter(category); setView("All events"); }}>
              <span className={`category-icon ${categoryColors[category] || "purple"}`}>{category === "Birthday" ? <Cake /> : category.includes("Anniversary") ? <Heart /> : category.includes("Work") || category.includes("Joining") ? <Users /> : <Sparkles />}</span>
              <span><strong>{category}</strong><small>{count} {count === 1 ? "moment" : "moments"}</small></span><ArrowRight size={16} />
            </button>;
          })}</div>
          <div className="custom-category"><div className="custom-cat-icon"><Plus size={20} /></div><div><strong>Have your own kind of day?</strong><p>Create a category that feels like you.</p></div><input value={customCategory} onChange={(event) => setCustomCategory(event.target.value)} placeholder="e.g. Our little tradition" onKeyDown={(event) => { if (event.key === "Enter") addCustomCategory(); }} /><button className="button secondary" onClick={addCustomCategory}>Create category</button></div>
        </section>}
        {view === "Notifications" && <section>
          <div className="page-heading row-heading"><div><div className="eyebrow">A GENTLE NUDGE, RIGHT ON TIME</div><h1>Your reminders</h1><p>Stay close to the moments you’ve asked us to remember.</p></div><button className="button secondary" onClick={enableNotifications}><Bell size={16} /> Enable browser alerts</button></div>
          <div className="notification-permission"><div className="permission-icon"><Bell size={20} /></div><div><strong>Bring reminders to your lock screen</strong><p>Allow notifications so you can get timely nudges when LifeRemind is open.</p></div><button className="text-button" onClick={enableNotifications}>Set up alerts <ArrowRight size={14} /></button></div>
          <div className="section-title"><h2>Recent activity</h2><span>{notices.length} reminders</span></div>
          <div className="notice-list">{notices.map((notice) => <div className="notice-row" key={notice.id}><div className="notice-icon"><AlarmClock size={17} /></div><div className="notice-content"><strong>{notice.title}</strong><p>{notice.message}</p><small>{new Date(notice.scheduledAt).toLocaleString()}</small></div><span className={`notice-status ${notice.status}`}>{notice.status}</span>{notice.status === "sent" && <button className="button secondary small-button" onClick={() => void snoozeNotice(notice)}>Snooze {notice.snoozeMinutes}m</button>}{notice.status !== "dismissed" && <button className="icon-button" title="Dismiss" onClick={() => dismissNotice(notice)}><Check size={16} /></button>}</div>)}</div>
          {notices.length === 0 && <EmptyState title="A little quiet for now." text="Add a reminder to any event and your notification history will show up here." onAdd={() => startCreate()} />}
        </section>}
        {view === "History" && <section>
          <div className="page-heading"><div className="eyebrow">THE GOOD TIMES, KEPT CLOSE</div><h1>Moments behind you.</h1><p>Take a look back at the anniversaries and milestones you’ve celebrated.</p></div>
          <div className="history-list">{events.map((event) => {
            const years = event.hasYear ? Math.max(0, today.getFullYear() - dayOnly(event.eventDate).getFullYear() - (dateKey(today).slice(5) < event.eventDate.slice(5) ? 1 : 0)) : null;
            return <div className="history-row" key={event.id}><div className={`event-dot ${categoryColors[event.category] || "purple"}`} /><div><strong>{event.title}</strong><small>{formatDate(event.eventDate, event.hasYear)}{years !== null && years > 0 ? ` · ${years} ${years === 1 ? "year" : "years"} of memories` : ""}</small></div><span className="history-category">{event.category}</span><button className="icon-button" onClick={() => startEdit(event)} title="Edit event"><Pencil size={15} /></button></div>;
          })}</div>
          {events.length === 0 && <EmptyState title="Your story starts with a date." text="Add a moment and it will be waiting here for you to look back on." onAdd={() => startCreate()} />}
        </section>}
        {view === "Settings" && <section>
          <div className="page-heading"><div className="eyebrow">MAKE IT FEEL LIKE YOURS</div><h1>Your settings</h1><p>A few little preferences to make remembering feel effortless.</p></div>
          <div className="settings-layout"><div className="settings-nav"><button className="active"><Bell size={16} /> Reminders</button><button onClick={() => setDarkMode(!darkMode)}><Moon size={16} /> Appearance</button><button onClick={() => setView("Profile")}><UserRound size={16} /> Account</button></div>
            <div className="settings-content"><div className="setting-section"><div className="setting-heading"><span className="setting-icon"><Bell size={18} /></span><div><h2>Reminder preferences</h2><p>Choose how LifeRemind helps you stay in the loop.</p></div></div>
              <div className="setting-row"><div><strong>Browser notifications</strong><p>Receive alerts on this device when reminders are due.</p></div><button className="button secondary small-button" onClick={enableNotifications}>Manage permissions</button></div>
              <div className="setting-row"><div><strong>Default reminder sound</strong><p>A little chime to make important dates hard to miss.</p></div><div className="sound-control"><select id="default-sound"><option value="chime">Soft chime</option><option value="bell">Bright bell</option><option value="soft">Gentle tone</option></select><button className="icon-button" title="Preview sound" onClick={() => previewSound((document.getElementById("default-sound") as HTMLSelectElement)?.value || "chime")}><span className="play-triangle">▶</span></button></div></div>
            </div><div className="setting-section"><div className="setting-heading"><span className="setting-icon lavender"><Moon size={18} /></span><div><h2>Appearance</h2><p>A calm palette for the time of day.</p></div></div><div className="setting-row"><div><strong>Dark theme</strong><p>Switch to a softer look for evening planning.</p></div><button className={`switch ${darkMode ? "on" : ""}`} role="switch" aria-checked={darkMode} onClick={() => setDarkMode(!darkMode)}><span /></button></div></div>
            <div className="setting-section"><div className="setting-heading"><span className="setting-icon mint"><ArrowDownToLine size={18} /></span><div><h2>Your event data</h2><p>Keep a copy of your memories, whenever you like.</p></div></div><div className="setting-row"><div><strong>Export backup</strong><p>Download your events as a JSON backup.</p></div><button className="button secondary small-button" onClick={exportEvents}><ArrowDownToLine size={15} /> Download backup</button></div><div className="setting-row"><div><strong>Restore from backup</strong><p>Import events from a LifeRemind backup file.</p></div><label className="button secondary small-button upload-button"><Upload size={15} /> Choose file<input type="file" accept=".json,application/json" onChange={(event) => void importEvents(event.target.files?.[0])} /></label></div><div className="setting-row"><div><strong>Export your calendar</strong><p>Download each event as a calendar (.ics) file.</p></div><button className="button secondary small-button" onClick={() => events.forEach((event) => downloadFile(`${event.title.replace(/[^a-z0-9]+/gi, "-").toLowerCase()}.ics`, eventIcs(event, user.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone), "text/calendar"))}><CalendarDays size={15} /> Export calendar</button></div></div></div></div>
        </section>}
        {view === "Profile" && <section>
          <div className="page-heading"><div className="eyebrow">THE PERSON BEHIND THE PLANS</div><h1>Your little corner.</h1><p>Keep your account details up to date.</p></div>
          <div className="profile-card"><div className="profile-hero"><span className="profile-avatar">{initials(user.name)}</span><div><h2>{user.name}</h2><p>{user.email}</p><span className="member-since"><Heart size={12} fill="currentColor" /> Your personal space</span></div></div><form className="profile-form" onSubmit={updateName}><label>Display name<input name="name" defaultValue={user.name} minLength={2} maxLength={80} required /></label><label>Email address<input value={user.email} disabled /></label><button className="button primary">Save changes <Check size={15} /></button></form><div className="account-footer"><div><strong>Ready to take a break?</strong><p>You can sign out of LifeRemind on this device.</p></div><button className="button danger-ghost" onClick={signOut}><LogOut size={15} /> Sign out</button></div></div>
        </section>}
      </div>
      <footer className="footer"><span>Made for remembering what matters <Heart size={12} fill="currentColor" /></span><span>{new Intl.DateTimeFormat(undefined, { dateStyle: "full" }).format(today)}</span></footer>
    </main>
    <nav className="mobile-bottom-nav">{[{ name: "Dashboard" as View, icon: Home }, { name: "All events" as View, icon: CalendarDays }, { name: "Calendar" as View, icon: CalendarDays }, { name: "Notifications" as View, icon: Bell }, { name: "Profile" as View, icon: UserRound }].map(({ name, icon: Icon }) => <button key={name} className={view === name ? "active" : ""} onClick={() => setView(name)}><Icon size={19} /><span>{name === "All events" ? "Events" : name}</span></button>)}</nav>
    {modal === "event" && <EventModal event={editing} initialDate={selectedDate} defaultCategory={defaultCategory} customCategories={userCategories} onClose={() => { setModal("none"); setEditing(null); setError(""); }} onSave={saveEvent} onPreview={previewSound} />}
    {modal === "wish" && wishEvent && <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setModal("none"); }}><section className="wish-modal"><button className="modal-close" onClick={() => setModal("none")} aria-label="Close"><X size={18} /></button><div className="wish-spark"><Sparkles size={22} /></div><div className="eyebrow">A LITTLE SOMETHING TO SHARE</div><h2>Make their day.</h2><p className="muted">A thoughtful starting point for {wishEvent.personName || wishEvent.title}.</p><textarea value={wishText} onChange={(event) => setWishText(event.target.value)} rows={5} aria-label="Edit your wish" /><div className="wish-actions"><button className="button secondary" onClick={() => { void navigator.clipboard?.writeText(wishText); setToast("Wish copied to clipboard."); }}><Upload size={15} /> Copy wish</button><button className="button whatsapp-button" onClick={shareWish}><Share2 size={15} /> Share on WhatsApp</button></div><small className="wish-disclaimer">A warm template, ready for your personal touch.</small></section></div>}
    {toast && <div className="toast"><span className="toast-check"><Check size={14} /></span>{toast}<button aria-label="Dismiss" onClick={() => setToast("")}><X size={14} /></button></div>}
  </div>;
}

function Dashboard({ user, today, todayEvents, tomorrowEvents, monthEvents, weekEvents, orderedEvents, birthdays, anniversaries, events, onAdd, onEdit, onWish, onView }: {
  user: User; today: Date; todayEvents: EventItem[]; tomorrowEvents: EventItem[]; monthEvents: EventItem[]; weekEvents: EventItem[]; orderedEvents: EventItem[]; birthdays: EventItem[];
  anniversaries: EventItem[]; events: EventItem[]; onAdd: () => void; onEdit: (event: EventItem) => void;
  onWish: (event: EventItem) => void; onView: (view: View) => void;
}) {
  const next = orderedEvents[0];
  return <section className="dashboard">
    <div className="welcome-row"><div><div className="date-line"><CloudSun size={15} /> {today.toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" })}</div><h1>{today.getHours() < 12 ? "Good morning" : today.getHours() < 18 ? "Good afternoon" : "Good evening"}, {user.name.split(" ")[0]} <span className="wave">✦</span></h1><p>Every little moment has a way of becoming a big one.</p></div><button className="button primary" onClick={onAdd}><Plus size={16} /> Add a moment</button></div>
    <div className="hero-card"><div className="hero-content"><div className="hero-chip"><span className="pulse-dot" /> YOUR NEXT LITTLE CELEBRATION</div>{next ? <>
      <h2>{next.title}</h2><p>{next.personName ? `A little love for ${next.personName}.` : `${prettyCategory(next.category)} · ${formatDate(next.eventDate, next.hasYear)}`}</p>
      <div className="countdown-line"><span className="count-number">{daysUntil(next)}</span><span className="count-label">{daysUntil(next) === 0 ? "It's today!" : daysUntil(next) === 1 ? "day to go" : "days to go"}</span><span className="count-divider" /><span className="count-date"><CalendarDays size={15} /> {formatDate(next.eventDate, false)}</span></div>
      <div className="hero-actions"><button className="button hero-button" onClick={() => onWish(next)}><Sparkles size={15} /> Write a wish</button><button className="hero-text-button" onClick={() => onEdit(next)}>View event <ArrowRight size={14} /></button></div>
    </> : <><h2>Something lovely<br />is waiting to happen.</h2><p>Add a date that matters and we’ll help you look forward to it.</p><button className="button hero-button" onClick={onAdd}><Plus size={15} /> Add your first event</button></>}</div>
      <div className="hero-decoration"><div className="hero-glow" /><div className="hero-orbit"><span className="orbit-star star-a">✦</span><span className="orbit-star star-b">✧</span><span className="orbit-star star-c">✦</span><div className="hero-calendar"><div className="calendar-top"><span /><span /><span /></div><div className="calendar-body"><Heart size={46} fill="currentColor" strokeWidth={1} /><span>make a moment</span></div></div></div><div className="floating-bubble bubble-one"><Heart size={16} fill="currentColor" /></div><div className="floating-bubble bubble-two"><Sparkles size={15} /></div><div className="hero-confetti c-one">✦</div><div className="hero-confetti c-two">·</div></div>
    </div>
    <div className="stats-row"><button className="stat-card" onClick={() => onView("All events")}><span className="stat-icon violet"><CalendarDays size={18} /></span><span><small>Moments saved</small><strong>{events.length}</strong><em>keep making memories</em></span><ArrowRight size={15} /></button><button className="stat-card" onClick={() => onView("Birthdays")}><span className="stat-icon coral"><Cake size={18} /></span><span><small>Birthday people</small><strong>{birthdays.length}</strong><em>you make their day</em></span><ArrowRight size={15} /></button><button className="stat-card" onClick={() => onView("Anniversaries")}><span className="stat-icon mint"><Heart size={18} /></span><span><small>Milestones</small><strong>{anniversaries.length}</strong><em>love in all its forms</em></span><ArrowRight size={15} /></button><button className="stat-card" onClick={() => onView("Upcoming")}><span className="stat-icon peach"><AlarmClock size={18} /></span><span><small>Coming up this week</small><strong>{weekEvents.length}</strong><em>little reasons to celebrate</em></span><ArrowRight size={15} /></button></div>
    {todayEvents.length > 0 && <div className="today-banner"><span className="today-emoji">🎉</span><div><strong>Today's the day!</strong><p>{todayEvents.map((event) => event.title).join(" · ")}</p></div><button className="text-button" onClick={() => onWish(todayEvents[0])}>Send a wish <ArrowRight size={14} /></button></div>}
    <div className="period-overview"><div><span className="period-icon tomorrow"><Clock3 size={15} /></span><span><small>TOMORROW</small><strong>{tomorrowEvents.length ? tomorrowEvents.map((event) => event.title).join(" · ") : "A little breathing room"}</strong></span></div><div><span className="period-icon this-month"><CalendarDays size={15} /></span><span><small>THIS MONTH</small><strong>{monthEvents.length ? `${monthEvents.length} ${monthEvents.length === 1 ? "moment" : "moments"} to keep close` : "A fresh page ahead"}</strong></span></div></div>
    <div className="dashboard-lower"><div className="upcoming-panel"><div className="section-title"><div><h2>Coming up</h2><p>Good things on the horizon.</p></div><button className="text-button" onClick={() => onView("Upcoming")}>See all <ArrowRight size={14} /></button></div>
      {orderedEvents.slice(0, 4).map((event) => <MiniEvent key={event.id} event={event} onEdit={onEdit} onWish={onWish} />)}
      {orderedEvents.length === 0 && <div className="mini-empty"><span className="mini-empty-icon"><CalendarDays size={18} /></span><span><strong>A fresh page.</strong><small>Add a birthday, anniversary, or just-because date.</small></span><button onClick={onAdd}><Plus size={15} /></button></div>}
    </div><div className="side-panel"><div className="month-widget"><div className="widget-heading"><div><span className="eyebrow">YOUR CALENDAR</span><h2>{today.toLocaleDateString(undefined, { month: "long", year: "numeric" })}</h2></div><span className="widget-calendar-icon"><CalendarDays size={19} /></span></div><MiniMonth today={today} events={orderedEvents} /></div><div className="tiny-note"><div className="tiny-note-icon"><Heart size={15} fill="currentColor" /></div><div><strong>It’s the little things.</strong><p>A note, a wish, a reminder — they all say “I’m thinking of you.”</p></div></div></div></div>
  </section>;
}

function MiniMonth({ today, events }: { today: Date; events: EventItem[] }) {
  const monthStart = new Date(today.getFullYear(), today.getMonth(), 1);
  const offset = (monthStart.getDay() + 6) % 7;
  const total = new Date(today.getFullYear(), today.getMonth() + 1, 0).getDate();
  const eventDays = new Set(Array.from({ length: total }, (_, index) => index + 1).filter((day) =>
    events.some((event) => eventOccursOn(event, new Date(today.getFullYear(), today.getMonth(), day, 12))),
  ));
  return <div className="mini-calendar"><div className="mini-weekdays">{["M", "T", "W", "T", "F", "S", "S"].map((day, index) => <span key={`${day}-${index}`}>{day}</span>)}</div><div className="mini-days">{Array.from({ length: offset + total }, (_, index) => {
    const day = index - offset + 1;
    if (day < 1) return <span key={`empty-${index}`} />;
    return <span key={day} className={`${day === today.getDate() ? "current" : ""} ${eventDays.has(day) ? "has-event" : ""}`}>{day}</span>;
  })}</div><div className="mini-cal-legend"><i /> {eventDays.size} {eventDays.size === 1 ? "moment" : "moments"} this month</div></div>;
}

function MiniEvent({ event, onEdit, onWish }: { event: EventItem; onEdit: (event: EventItem) => void; onWish: (event: EventItem) => void }) {
  const days = daysUntil(event) ?? 0;
  const next = occurrenceDate(event) || dayOnly(event.eventDate);
  return <div className="mini-event-row"><div className={`mini-date ${categoryColors[event.category] || "purple"}`}><strong>{next.getDate()}</strong><small>{next.toLocaleDateString(undefined, { month: "short" }).toUpperCase()}</small></div><div className="mini-event-info"><div><strong>{event.title}</strong>{event.personName && <small>{event.personName}</small>}</div><span className={`tiny-tag ${categoryColors[event.category] || "purple"}`}>{prettyCategory(event.category)}</span></div><span className="mini-countdown">{days === 0 ? "Today" : days === 1 ? "Tomorrow" : `${days} days`}</span><button className="mini-wish" title="Write a wish" onClick={() => onWish(event)}><Sparkles size={15} /></button><button className="mini-edit" title="Edit event" onClick={() => onEdit(event)}><ArrowRight size={15} /></button></div>;
}

function EventCard({ event, onEdit, onDelete, onWish }: { event: EventItem; onEdit: (event: EventItem) => void; onDelete: (event: EventItem) => void; onWish: (event: EventItem) => void }) {
  const days = daysUntil(event);
  const date = occurrenceDate(event);
  const completedYears = event.hasYear && event.recurrenceType === "yearly" ? Math.max(0, (date?.getFullYear() ?? new Date().getFullYear()) - dayOnly(event.eventDate).getFullYear()) : 0;
  return <article className="event-card">
    <div className="event-card-cover" style={event.image ? { backgroundImage: `linear-gradient(180deg,transparent 35%,rgba(31,25,48,.56)),url("${event.image}")` } : undefined}>
      {!event.image && <div className={`cover-shape ${categoryColors[event.category] || "purple"}`}><span className="cover-orbit" /><span className="cover-glyph">{event.category === "Birthday" ? <Cake size={39} /> : event.category.includes("Anniversary") ? <Heart size={42} /> : <Sparkles size={40} />}</span><span className="cover-spark s1">✦</span><span className="cover-spark s2">✧</span><span className="cover-spark s3">·</span></div>}
      <span className={`category-tag ${categoryColors[event.category] || "purple"}`}>{event.category}</span><div className="card-actions"><button className="card-icon" title="Edit event" onClick={() => onEdit(event)}><Pencil size={14} /></button><button className="card-icon" title="Delete event" onClick={() => onDelete(event)}><Trash2 size={14} /></button></div>
      <div className="cover-date"><strong>{date?.getDate() ?? "—"}</strong><span>{date?.toLocaleDateString(undefined, { month: "short" }).toUpperCase()}</span></div>
    </div><div className="event-card-body"><div className="event-card-title"><div><h3>{event.title}</h3>{event.personName && <span>{event.personName}</span>}</div><div className="days-pill">{days === 0 ? "Today" : days === 1 ? "Tomorrow" : `${days} days`}</div></div>
      <p className="event-card-desc">{event.description || `${prettyCategory(event.category)}${event.hasYear ? ` · ${formatDate(event.eventDate, true)}` : ` · Every year on ${formatDate(event.eventDate, false)}`}`}</p>
      <div className="event-card-meta">{event.location && <span><MapPin size={13} />{event.location}</span>}<span><AlarmClock size={13} />{event.reminders.length ? `${event.reminders.length} reminder${event.reminders.length === 1 ? "" : "s"}` : "No reminders set"}</span></div>
      <div className="event-card-footer"><span>{completedYears > 0 ? `${ordinal(completedYears)} ${event.category === "Birthday" ? "birthday" : "anniversary"}` : event.recurrenceType === "once" ? "One time" : "Every year"}</span><button className="text-button" onClick={() => onWish(event)}><Sparkles size={14} /> Send a wish</button></div>
    </div>
  </article>;
}

function EmptyState({ title, text, onAdd }: { title: string; text: string; onAdd: () => void }) {
  return <div className="empty-state"><div className="empty-illustration"><div className="empty-circle"><CalendarDays size={26} /></div><span className="empty-star one">✦</span><span className="empty-star two">✧</span></div><h2>{title}</h2><p>{text}</p><button className="button primary" onClick={onAdd}><Plus size={16} /> Add your first event</button></div>;
}

function CalendarView({ events, month, selectedDate, onMonth, onSelect, onAdd, onEdit, onDelete }: {
  events: EventItem[]; month: Date; selectedDate: string; onMonth: (date: Date) => void; onSelect: (date: string) => void;
  onAdd: (date?: string) => void; onEdit: (event: EventItem) => void; onDelete: (event: EventItem) => void;
}) {
  const [mode, setMode] = useState<"month" | "week" | "day" | "year">("month");
  const selected = dayOnly(selectedDate);
  const offset = (new Date(month.getFullYear(), month.getMonth(), 1).getDay() + 6) % 7;
  const days = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  const firstDay = new Date(selected);
  firstDay.setDate(firstDay.getDate() - ((firstDay.getDay() + 6) % 7));
  const monthDates = Array.from({ length: days }, (_, index) => new Date(month.getFullYear(), month.getMonth(), index + 1, 12));
  const visibleDates = mode === "month" ? monthDates
    : mode === "week" ? Array.from({ length: 7 }, (_, index) => new Date(firstDay.getFullYear(), firstDay.getMonth(), firstDay.getDate() + index, 12))
      : mode === "day" ? [selected] : [];
  const items = visibleDates.flatMap((date) => events.filter((event) => eventOccursOn(event, date)).map((event) => ({ event, date })));
  const selectedItems = events.filter((event) => eventOccursOn(event, selected)).map((event) => ({ event, date: selected }));
  const yearItems = events.filter((event) => Array.from({ length: 12 }, (_, index) =>
    Array.from({ length: new Date(month.getFullYear(), index + 1, 0).getDate() }, (__, day) => eventOccursOn(event, new Date(month.getFullYear(), index, day + 1, 12))).some(Boolean),
  ).some(Boolean));
  const changePeriod = (direction: number) => {
    if (mode === "year") { onMonth(new Date(month.getFullYear() + direction, month.getMonth(), 1)); return; }
    if (mode === "week" || mode === "day") {
      const next = new Date(selected);
      next.setDate(next.getDate() + direction * (mode === "week" ? 7 : 1));
      onSelect(dateKey(next)); onMonth(new Date(next.getFullYear(), next.getMonth(), 1)); return;
    }
    onMonth(new Date(month.getFullYear(), month.getMonth() + direction, 1));
  };
  const selectDate = (key: string) => { onSelect(key); onMonth(dayOnly(key)); };
  const periodTitle = mode === "year" ? String(month.getFullYear())
    : mode === "day" ? selected.toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric", year: "numeric" })
      : mode === "week" ? `Week of ${firstDay.toLocaleDateString(undefined, { month: "short", day: "numeric" })}`
        : month.toLocaleDateString(undefined, { month: "long", year: "numeric" });
  return <section className="calendar-page"><div className="page-heading row-heading"><div><div className="eyebrow">A MONTH FULL OF POSSIBILITIES</div><h1>Your calendar.</h1><p>See what’s coming, and make room for a little celebration.</p></div><button className="button primary" onClick={() => onAdd(selectedDate)}><Plus size={16} /> Add event</button></div>
    <div className="calendar-layout"><div className="calendar-panel"><div className="calendar-toolbar"><div><h2>{periodTitle}</h2><span>{mode === "year" ? `${yearItems.length} moments this year` : `${items.length} ${items.length === 1 ? "moment" : "moments"} in view`}</span></div><div className="calendar-controls"><div className="calendar-modes">{(["month", "week", "day", "year"] as const).map((item) => <button key={item} className={mode === item ? "active" : ""} onClick={() => setMode(item)}>{item[0].toUpperCase() + item.slice(1)}</button>)}</div><div className="month-controls"><button className="button secondary small-button" onClick={() => { const now = new Date(); onMonth(new Date(now.getFullYear(), now.getMonth(), 1)); onSelect(dateKey(now)); }}>Today</button><button className="icon-button" aria-label="Previous period" onClick={() => changePeriod(-1)}><ChevronLeft size={17} /></button><button className="icon-button" aria-label="Next period" onClick={() => changePeriod(1)}><ChevronRight size={17} /></button></div></div></div>
      {mode === "year" ? <div className="year-calendar">{Array.from({ length: 12 }, (_, monthIndex) => {
        const monthDays = new Date(month.getFullYear(), monthIndex + 1, 0).getDate();
        const monthOffset = (new Date(month.getFullYear(), monthIndex, 1).getDay() + 6) % 7;
        const markedDays = new Set(Array.from({ length: monthDays }, (_, index) => index + 1).filter((day) => events.some((event) => eventOccursOn(event, new Date(month.getFullYear(), monthIndex, day, 12)))));
        return <button className="year-month" key={monthIndex} onClick={() => { const first = new Date(month.getFullYear(), monthIndex, 1, 12); onMonth(first); onSelect(dateKey(first)); setMode("month"); }}>
          <strong>{new Date(month.getFullYear(), monthIndex, 1).toLocaleDateString(undefined, { month: "long" })}</strong>
          <span className="year-month-days">{Array.from({ length: monthOffset + monthDays }, (_, index) => { const day = index - monthOffset + 1; return <i key={index} className={`${day < 1 ? "blank" : ""} ${day > 0 && markedDays.has(day) ? "has-event" : ""}`}>{day > 0 ? day : ""}</i>; })}</span>
        </button>;
      })}</div> : <div className={`full-calendar ${mode === "day" ? "day-mode" : ""}`}><div className="full-weekdays">{(mode === "month" ? ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"] : visibleDates.map((date) => date.toLocaleDateString(undefined, { weekday: "short", month: "numeric", day: "numeric" }))).map((day, index) => <span key={`${day}-${index}`}>{day}</span>)}</div><div className={`full-days ${mode === "day" ? "single-day-grid" : ""}`}>{mode === "month" && Array.from({ length: offset }, (_, index) => <div key={`blank-${index}`} className="calendar-cell outside" />)}{visibleDates.map((date) => {
        const key = dateKey(date);
        const dateEvents = items.filter(({ date: itemDate }) => dateKey(itemDate) === key);
        const todayKey = dateKey(new Date());
        return <button key={key} className={`calendar-cell ${selectedDate === key ? "selected" : ""} ${key === todayKey ? "today" : ""}`} onClick={() => selectDate(key)} onDoubleClick={() => onAdd(key)}><span className="calendar-day-number">{date.getDate()}</span>{dateEvents.slice(0, mode === "day" ? 12 : 2).map(({ event }) => <span key={event.id} className={`calendar-event-chip ${categoryColors[event.category] || "purple"}`} title={event.title}>{event.title}</span>)}{dateEvents.length > 2 && mode !== "day" && <span className="more-events">+{dateEvents.length - 2} more</span>}</button>;
      })}</div></div>}
      {mode !== "year" && <div className="calendar-hint"><span className="hint-dot" /> Double-click a day to add an event</div>}</div>
      <aside className="selected-day-panel"><div className="selected-day-head"><div className="eyebrow">YOUR DAY</div><strong>{dayOnly(selectedDate).toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" })}</strong><span>{selectedItems.length ? `${selectedItems.length} ${selectedItems.length === 1 ? "moment" : "moments"} planned` : "A little breathing room"}</span></div>
        {selectedItems.map(({ event }) => <div className="selected-event" key={event.id}><span className={`selected-event-dot ${categoryColors[event.category] || "purple"}`} /><div><strong>{event.title}</strong><small>{event.personName || event.category}{event.eventTime ? ` · ${event.eventTime}` : ""}</small></div><div className="selected-event-actions"><button className="icon-button" title="Edit event" onClick={() => onEdit(event)}><Pencil size={14} /></button><button className="icon-button" title="Delete event" onClick={() => onDelete(event)}><Trash2 size={14} /></button></div></div>)}
        {selectedItems.length === 0 && <div className="selected-empty"><div className="selected-empty-icon"><Sparkles size={18} /></div><strong>A day with room to grow.</strong><p>Add a memory to this date or leave it open for something wonderful.</p></div>}
        <button className="button secondary add-to-day" onClick={() => onAdd(selectedDate)}><Plus size={15} /> Add to this day</button>
        <div className="calendar-legend"><span><i className="rose" /> Birthday</span><span><i className="violet" /> Anniversary</span><span><i className="teal" /> Work & life</span></div>
      </aside>
    </div>
  </section>;
}

function EventModal({ event, initialDate, defaultCategory, customCategories, onClose, onSave, onPreview }: {
  event: EventItem | null; initialDate: string; defaultCategory: string; customCategories: string[]; onClose: () => void;
  onSave: (event: FormEvent<HTMLFormElement>) => void; onPreview: (sound: string) => void;
}) {
  const initial = event || { ...emptyEvent, category: defaultCategory, eventDate: initialDate };
  const reminderDays = initial.reminders.filter((reminder) => reminder.enabled).map((reminder) => reminder.daysBefore).join(", ");
  return <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}><section className="event-modal" aria-labelledby="event-modal-title">
    <div className="modal-header"><div><span className="eyebrow">{event ? "A LITTLE UPDATE" : "MAKE IT A MOMENT"}</span><h2 id="event-modal-title">{event ? "Edit your event" : "Add a special date"}</h2><p>All the details you’ll want close at hand.</p></div><button className="modal-close" onClick={onClose} aria-label="Close"><X size={18} /></button></div>
    <form className="event-form" onSubmit={onSave}>
      <div className="form-grid"><label className="full-field">Event title <span className="required">*</span><input name="title" defaultValue={initial.title} placeholder="e.g. Mum's birthday" required maxLength={120} /></label>
        <label>Category <span className="required">*</span><select name="category" defaultValue={initial.category}>{[...new Set([...categories, ...customCategories])].map((category) => <option key={category}>{category}</option>)}</select></label>
        <label>For someone special<input name="personName" defaultValue={initial.personName} placeholder="Name (optional)" maxLength={120} /></label>
        <label>Event date <span className="required">*</span><input type="date" name="eventDate" defaultValue={initial.eventDate || initialDate} required /></label>
        <label>Time <span className="optional">optional</span><input type="time" name="eventTime" defaultValue={initial.eventTime || ""} /></label>
        <label className="full-field check-label"><input type="checkbox" name="hasYear" defaultChecked={initial.hasYear} /><span>This event has a specific year</span><small>Uncheck for birthdays and annual dates without a birth year.</small></label>
        <label className="full-field">Description<textarea name="description" rows={2} defaultValue={initial.description} placeholder="What makes this day special?" maxLength={5000} /></label>
        <label>Location<input name="location" defaultValue={initial.location} placeholder="Where you'll celebrate" maxLength={300} /></label>
        <label>Photo URL <span className="optional">optional</span><input name="image" type="url" defaultValue={initial.image} placeholder="https://…" maxLength={2000} /></label>
        <label className="full-field">Notes & memories<textarea name="notes" rows={2} defaultValue={initial.notes} placeholder="Gift ideas, favourite memories, anything to remember…" maxLength={5000} /></label>
        <div className="form-divider full-field"><span>Make it repeat</span></div>
        <label>Repeat<select name="recurrenceType" defaultValue={initial.recurrenceType}><option value="yearly">Every year</option><option value="monthly">Every month</option><option value="weekly">Every week</option><option value="daily">Every day</option><option value="once">One time only</option><option value="custom">Custom interval (months)</option></select></label>
        <label>Every <span className="optional">for custom repeats</span><div className="input-suffix"><input name="recurrenceInterval" type="number" min="1" max="365" defaultValue={initial.recurrenceInterval} /><span>intervals</span></div></label>
        <div className="form-divider full-field"><span>Gently remind me</span></div>
        <label>Days before <span className="optional">comma-separated, 0 = event day</span><input name="reminderDays" defaultValue={reminderDays} placeholder="30, 7, 1, 0" inputMode="numeric" /></label>
        <label>Reminder time<input name="reminderTime" type="time" defaultValue={initial.reminders[0]?.time || "08:00"} /></label>
        <label>Snooze duration <span className="optional">minutes</span><input name="snoozeMinutes" type="number" min="5" max="240" defaultValue={initial.reminders[0]?.snoozeMinutes || 10} /></label>
        <label>Notification sound<div className="sound-control full-sound"><select name="sound" defaultValue={initial.sound}><option value="chime">Soft chime</option><option value="bell">Bright bell</option><option value="soft">Gentle tone</option></select><button type="button" className="icon-button" title="Preview sound" onClick={(click) => { const select = click.currentTarget.previousElementSibling as HTMLSelectElement; onPreview(select.value); }}><span className="play-triangle">▶</span></button></div></label>
      </div>
      <div className="modal-footer"><span><CircleHelp size={14} /> You can change these details any time.</span><div><button type="button" className="button secondary" onClick={onClose}>Cancel</button><button className="button primary"><Check size={15} /> {event ? "Save changes" : "Save event"}</button></div></div>
    </form>
  </section></div>;
}

export default App;
