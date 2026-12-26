function keyFor(date) {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}-${String(date.getUTCDate()).padStart(2, "0")}`;
}

export function occurrenceKeys(event, horizon, now = new Date()) {
  const [baseYear, baseMonth, baseDay] = event.event_date.split("-").map(Number);
  const start = Date.UTC(baseYear, baseMonth - 1, baseDay, 12);
  const from = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate() - 1, 12);
  const until = from + horizon * 86400000;
  const keys = [];
  const add = (date) => {
    const time = date.getTime();
    if (time >= from && time <= until) keys.push(keyFor(date));
  };
  if (event.recurrence_type === "once") {
    const date = new Date(start);
    if (start >= from) add(date);
  } else if (event.recurrence_type === "yearly") {
    const firstYear = Math.max(baseYear, now.getFullYear() - 1);
    for (let year = firstYear; year <= now.getFullYear() + 2; year++) {
      const occurrenceDay = Math.min(baseDay, new Date(Date.UTC(year, baseMonth, 0)).getUTCDate());
      add(new Date(Date.UTC(year, baseMonth - 1, occurrenceDay, 12)));
    }
  } else if (["monthly", "custom"].includes(event.recurrence_type)) {
    const step = Math.max(1, event.recurrence_interval || 1);
    const monthDiff = (now.getFullYear() - baseYear) * 12 + now.getMonth() - (baseMonth - 1);
    let count = Math.max(0, Math.floor(monthDiff / step));
    let date = new Date(Date.UTC(baseYear, baseMonth - 1 + count * step, 1, 12));
    date.setUTCDate(Math.min(baseDay, new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate()));
    while (date.getTime() <= until && count < 5000) {
      add(date);
      count += 1;
      date = new Date(Date.UTC(baseYear, baseMonth - 1 + count * step, 1, 12));
      date.setUTCDate(Math.min(baseDay, new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate()));
    }
  } else {
    const step = Math.max(1, event.recurrence_interval || 1) * (event.recurrence_type === "weekly" ? 7 : 1);
    let date = new Date(start);
    if (date.getTime() < from) {
      const elapsed = Math.ceil((from - date.getTime()) / 86400000);
      date = new Date(date.getTime() + Math.ceil(elapsed / step) * step * 86400000);
    }
    let guard = 0;
    while (date.getTime() <= until && guard < 4000) {
      add(date);
      date = new Date(date.getTime() + step * 86400000);
      guard += 1;
    }
  }
  return [...new Set(keys)];
}

export function localTimeAsUtc(dateKey, time, timezone) {
  const [year, month, day] = dateKey.split("-").map(Number);
  const [hour, minute] = time.split(":").map(Number);
  const wanted = Date.UTC(year, month - 1, day, hour, minute);
  let result = wanted;
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  });
  for (let attempt = 0; attempt < 3; attempt++) {
    const values = Object.fromEntries(formatter.formatToParts(new Date(result)).map((part) => [part.type, part.value]));
    const observed = Date.UTC(Number(values.year), Number(values.month) - 1, Number(values.day), Number(values.hour), Number(values.minute));
    const diff = wanted - observed;
    result += diff;
    if (!diff) break;
  }
  return new Date(result);
}
