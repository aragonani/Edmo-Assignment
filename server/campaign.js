import { Temporal } from '@js-temporal/polyfill';
import { briefErrors, budgetError, textFields, validBudget } from '../src/planner/brief.js';
import { recommend } from '../src/planner/recommendations.js';

export class InvalidInput extends Error {
  constructor(message, fields = {}, issues) {
    super(message);
    this.fields = fields;
    this.issues = issues;
  }
}

function prepareBrief(input) {
  const fields = briefErrors(input ?? {});
  if (Object.keys(fields).length) throw new InvalidInput('Check the highlighted fields.', fields);
  const { date, time, timeZone, registrationGoal, paidBudgetCents } = input;
  let startsAt;
  try {
    const event = Temporal.PlainDateTime.from(`${date}T${time}`);
    startsAt = event.toZonedDateTime(timeZone, { disambiguation: 'reject' }).toInstant().toString();
  } catch {
    throw new InvalidInput('Check the start time.', {
      time: 'This time is skipped or repeated by a clock change. Choose another time.',
    });
  }
  const brief = { date, time, startsAt, timeZone, registrationGoal, paidBudgetCents };
  for (const key of Object.keys(textFields)) brief[key] = input[key].trim();
  return brief;
}

export function restoreBrief(row) {
  const local = Temporal.Instant.from(row.startsAt).toZonedDateTimeISO(row.timeZone);
  return { ...row, date: local.toPlainDate().toString(), time: local.toPlainTime().toString({ smallestUnit: 'minute' }) };
}

function refreshOptions(brief, previous) {
  const options = recommend(brief);
  if (!previous?.brief) return options;
  const saved = new Map(previous.options.map(option => [option.id, option]));
  const customized = recommend(previous.brief).some(option =>
    saved.get(option.id)?.budgetCents !== option.budgetCents);
  return options.map(option => {
    const original = saved.get(option.id);
    if (!original) return option;
    return {
      ...option, selected: original.selected,
      budgetCents: customized ? original.budgetCents : option.budgetCents,
    };
  });
}

// Accept only editable properties. Derive targeting, rates, estimates and audit identity on the server.
export function prepareChange(input, previous) {
  const { brief, title, options } = input ?? {};
  if ([brief, title, options].filter(value => value !== undefined).length !== 1) {
    throw new InvalidInput('Submit a brief, a title or channel changes in each request.');
  }
  if (brief !== undefined) {
    const prepared = prepareBrief(brief);
    return {
      title: prepared.title, brief: prepared, options: refreshOptions(prepared, previous),
      events: [[previous?.brief ? 'brief.edited' : 'brief.created', 'brief']],
    };
  }
  if (options === undefined) {
    if (typeof title !== 'string' || !title.trim() || title.trim().length > 120 || title.includes('\0')) {
      throw new InvalidInput('Enter a draft name of 1 to 120 characters.');
    }
    return {
      title: title.trim(), brief: previous?.brief && { ...previous.brief, title: title.trim() },
      options: previous?.options, events: [[previous ? 'plan.renamed' : 'plan.created', 'plan']],
    };
  }
  if (!previous?.brief) throw new InvalidInput('Complete the event brief before choosing channels.');
  if (!Array.isArray(options) || !options.length) throw new InvalidInput('Send at least one channel change.');

  const next = previous.options.map(option => ({ ...option }));
  const seen = new Set();
  const events = [];
  for (const change of options) {
    const channel = next.find(option => option.id === change?.id);
    if (!channel || seen.has(channel.id)) throw new InvalidInput('Unknown or duplicate channel.');
    seen.add(channel.id);
    const { id, budgetCents, selected } = change;
    if (budgetCents === undefined && selected === undefined) {
      throw new InvalidInput('Specify a selection or budget for ' + id + '.');
    }
    if (budgetCents !== undefined) {
      if (!validBudget(budgetCents)) throw new InvalidInput(budgetError, { [id]: budgetError });
      if (channel.budgetCents !== budgetCents) events.push(['option.budget', id]);
      channel.budgetCents = budgetCents;
    }
    if (selected !== undefined) {
      if (typeof selected !== 'boolean') throw new InvalidInput('Selection must be true or false.');
      if (channel.selected !== selected) events.push([selected ? 'option.selected' : 'option.deselected', id]);
      channel.selected = selected;
    }
  }
  return { title: previous.title, brief: previous.brief, options: next, events };
}
