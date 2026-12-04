const oneDay = 86_400_000;
const dateFormat = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai", dateStyle: "short" });

export function shanghaiDate(instant: string | Date = new Date()) {
  return dateFormat.format(typeof instant === "string" ? new Date(instant) : instant);
}

export function shanghaiTime(instant: string | Date = new Date()) {
  const date = typeof instant === "string" ? new Date(instant) : instant;
  const time = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Shanghai", hour: "2-digit", minute: "2-digit" }).format(date);
  return shanghaiDate(date) + "T" + time;
}

export function parseCommunicationTime(value: string): string | undefined {
  const match = /^(\d{4})[-/年](\d{1,2})[-/月](\d{1,2})日?(?:[T ](\d{1,2}):(\d\d)(?::(\d\d)(?:\.(\d{1,3}))?)?(Z|[+-]\d\d:\d\d)?)?$/i.exec(value.trim());
  if (!match) return;
  const [, year, month, day, hour = "00", minute = "00", second = "00", fraction = "0", zone = "+08:00"] = match;
  const calendar = calendarDate(Number(year), Number(month), Number(day));
  if (!calendar || Number(hour) > 23 || Number(minute) > 59 || Number(second) > 59) return;
  const date = new Date(`${calendar}T${hour.padStart(2, "0")}:${minute}:${second}.${fraction.padEnd(3, "0")}${zone}`);
  if (Number.isFinite(date.getTime())) return date.toISOString();
}

function calendarDate(year: number, month: number, day: number) {
  if (year < 1900 || year > 9999 || month < 1 || month > 12 || day < 1 || day > 31) return;
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCMonth() === month - 1) return date.toISOString().slice(0, 10);
}

export function daysBetween(later: string, earlier: string) {
  return Math.floor((Date.parse(later) - Date.parse(earlier)) / oneDay);
}

export function addBusinessDays(date: string, days: number) {
  return new Date(Date.parse(date) + days * oneDay).toISOString().slice(0, 10);
}

export function resolveTimeExpressions(body: string, occurredAt: string) {
  const base = shanghaiDate(occurredAt);
  const [year, month] = base.split("-").map(Number);
  const weekday = new Date(base).getUTCDay() || 7;
  const nextMonth = new Date(Date.UTC(year, month, 1));
  const pattern = /(?:(\d{4})\s*[年/-]\s*)?(\d{1,2})\s*[月/-]\s*(\d{1,2})(?:\s*[日号])?(?!\d)|下个?月(?:月底|底|\d{1,2}(?:日|号))?|下周(?:[一二三四五六日天])?|月底|三天后|3天后|后天|明天/g;
  return [...body.matchAll(pattern)].slice(0, 8).flatMap(([expression, specifiedYear, numericMonth, day]) => {
    let date: string | undefined;
    let approximate = false;
    if (numericMonth) {
      date = calendarDate(Number(specifiedYear || year), Number(numericMonth), Number(day));
      approximate = !specifiedYear;
    } else if (expression.startsWith("下周")) {
      const detail = expression.slice(2);
      const offset = detail ? "一二三四五六日".indexOf(detail === "天" ? "日" : detail) : 0;
      date = addBusinessDays(base, 8 - weekday + offset);
      approximate = !detail;
    } else if (expression.startsWith("下个月") || expression.startsWith("下月")) {
      const requestedDay = expression.match(/\d+/u)?.[0];
      if (requestedDay) date = calendarDate(nextMonth.getUTCFullYear(), nextMonth.getUTCMonth() + 1, Number(requestedDay));
      else if (expression.endsWith("月底")) date = new Date(Date.UTC(year, month + 1, 0)).toISOString().slice(0, 10);
      else date = nextMonth.toISOString().slice(0, 10);
      approximate = !requestedDay;
    } else if (expression === "月底") {
      date = new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
      approximate = true;
    } else {
      date = addBusinessDays(base, expression === "明天" ? 1 : expression === "后天" ? 2 : 3);
    }
    return date ? [{ expression, date, base, approximate }] : [];
  });
}
