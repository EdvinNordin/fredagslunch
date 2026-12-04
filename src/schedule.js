export function isBeforeScheduledPollClose(now, timezone, closeExpression) {
  const fields = closeExpression.trim().split(/\s+/);
  if (fields.length !== 5) {
    return false;
  }

  const [minuteField, hourField, , , weekdayField] = fields;
  if (!/^\d+$/.test(minuteField) || !/^\d+$/.test(hourField) || weekdayField !== "5") {
    return false;
  }

  const closeMinute = Number(minuteField);
  const closeHour = Number(hourField);
  if (closeMinute > 59 || closeHour > 23) {
    return false;
  }

  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23"
  }).formatToParts(now);
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  const minuteOfDay = Number(values.hour) * 60 + Number(values.minute);

  return values.weekday === "Fri" && minuteOfDay < closeHour * 60 + closeMinute;
}
