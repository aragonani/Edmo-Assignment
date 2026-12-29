export const timeZones = {
  'America/New_York': 'Eastern (ET)',
  'America/Chicago': 'Central (CT)',
  'America/Denver': 'Mountain (MT)',
  'America/Phoenix': 'Arizona (MST)',
  'America/Los_Angeles': 'Pacific (PT)',
  'America/Anchorage': 'Alaska (AKT)',
  'Pacific/Honolulu': 'Hawaii (HST)',
  UTC: 'UTC',
};

// Leave headroom for integer multiplication by channel percentages and for totals.
export function validBudget(cents) {
  return Number.isSafeInteger(cents) && cents >= 0 && cents <= Number.MAX_SAFE_INTEGER / 100;
}

export function parseDollars(value) {
  const amount = value.trim().replace(/^\$/, '').replace(/^\./, '0.');
  const match = /^(\d+|\d{1,3}(?:,\d{3})+)(?:\.(\d{1,2}))?$/.exec(amount);
  if (!match) return null;
  const cents = Number(match[1].replaceAll(',', '') + (match[2] ?? '').padEnd(2, '0'));
  return validBudget(cents) ? cents : null;
}

export const budgetError = 'Enter a nonnegative USD amount with up to two decimal places.';
export const textFields = {
  title: ['Event title', 120],
  program: ['Program', 120],
  eventType: ['Event type', 60],
  audience: ['Audience', 300],
};

export function briefErrors(brief) {
  const fields = {};
  for (const [key, [label, max]] of Object.entries(textFields)) {
    const value = brief[key];
    if (typeof value !== 'string' || !value.trim() || value.trim().length > max || value.includes('\0')) {
      fields[key] = `${label} must be between 1 and ${max} characters.`;
    }
  }
  const day = typeof brief.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(brief.date)
    ? new Date(brief.date + 'T00:00:00Z') : null;
  if (!day || !Number.isFinite(day.getTime()) || day.toISOString().slice(0, 10) !== brief.date ||
      day.getUTCFullYear() < 1) fields.date = 'Enter a valid event date.';
  if (typeof brief.time !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(brief.time)) {
    fields.time = 'Enter a valid start time.';
  }
  if (typeof brief.timeZone !== 'string' || !Object.hasOwn(timeZones, brief.timeZone)) {
    fields.timeZone = 'Choose a time zone.';
  }
  if (!Number.isSafeInteger(brief.registrationGoal) || brief.registrationGoal < 1) {
    fields.registrationGoal = 'Enter a positive whole number.';
  }
  if (!validBudget(brief.paidBudgetCents)) fields.paidBudgetCents = budgetError;
  return fields;
}
