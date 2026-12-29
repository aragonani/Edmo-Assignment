import React, { useRef, useState } from 'react';
import { ArrowRight, CalendarDays, ClipboardList, Target } from 'lucide-react';
import { briefErrors, parseDollars, textFields, timeZones } from '../planner/brief.js';
import { request } from './api.js';

const sample = {
  eventType: 'Webinar', program: 'Online MBA', title: 'Online MBA information session',
  date: '2027-01-14', time: '18:00', timeZone: 'America/New_York', audience: 'Working professionals',
  registrationGoal: '100', paidBudgetCents: '4000',
};

function initialValues(plan) {
  if (!plan?.brief) return { title: plan?.title ?? '', timeZone: 'America/New_York' };
  const { registrationGoal, paidBudgetCents, ...details } = plan.brief;
  return { ...details, registrationGoal: String(registrationGoal), paidBudgetCents: String(paidBudgetCents / 100) };
}

export function Brief({ plan, onCancel, onSaved }) {
  const [values, setValues] = useState(() => initialValues(plan));
  const [fields, setFields] = useState({});
  const [error, setError] = useState(null);
  const [pending, setPending] = useState(false);
  const form = useRef(null);
  const editing = Boolean(plan?.brief);

  function showErrors(messages) {
    setFields(messages);
    requestAnimationFrame(() => form.current?.querySelector('[aria-invalid=true]')?.focus());
  }

  async function save(event) {
    event.preventDefault();
    const goal = values.registrationGoal?.trim();
    const brief = {
      ...values,
      registrationGoal: /^\d+$/.test(goal) ? Number(goal) : null,
      paidBudgetCents: parseDollars(values.paidBudgetCents ?? ''),
    };
    const errors = briefErrors(brief);
    if (Object.keys(errors).length) return showErrors(errors);
    setPending(true);
    setError(null);
    try {
      const result = await request(plan ? 'plans/' + plan.id : 'plans', plan ? 'PATCH' : 'POST',
        { brief, revision: plan?.revision });
      onSaved(result);
    } catch (err) {
      if (Object.keys(err.fields ?? {}).length) showErrors(err.fields);
      else setError(err);
      setPending(false);
    }
  }

  function field(name, label, props = {}) {
    const input = {
      ...props, id: name, name, required: true, disabled: pending,
      value: values[name] ?? '', maxLength: textFields[name]?.[1],
      'aria-invalid': Boolean(fields[name]), 'aria-describedby': fields[name] ? name + '-error' : undefined,
      onChange: e => {
        setValues({ ...values, [name]: e.target.value });
        setFields({ ...fields, [name]: undefined });
      },
    };
    return <div className={'field ' + name}>
      <label htmlFor={name}>{label}</label>
      {name === 'timeZone'
        ? <select {...input}>{Object.entries(timeZones).map(([key, zone]) =>
          <option key={key} value={key}>{zone}</option>)}</select>
        : <input {...input} />}
      {fields[name] && <small id={name + '-error'} className="invalid">{fields[name]}</small>}
    </div>;
  }

  return <div className="brief-page">
    <div className="page-heading">
      <div><h1>{editing ? 'Edit event brief' : 'Event brief'}</h1>
        <p>Tell us about your event to get four campaign recommendations.</p></div>
      {!editing && <button type="button" disabled={pending} className="sample" onClick={() => {
        setValues({ ...sample, title: plan?.title || sample.title });
        setFields({});
        setError(null);
      }}><ClipboardList size={17} /> Use sample brief</button>}
    </div>
    <form className="brief-form" ref={form} noValidate onSubmit={save}>
      <section>
        <h2><CalendarDays /> Event details</h2>
        <div className="fields">
          {field('title', 'Event title', { placeholder: sample.title })}
          {field('eventType', 'Event type', { list: 'events', placeholder: 'Webinar' })}
          <datalist id="events">{['Webinar', 'Open house', 'Information session', 'Campus tour', 'Workshop'].map(
            event => <option key={event} value={event} />)}</datalist>
          {field('program', 'Program', { placeholder: sample.program })}
          {field('date', 'Event date', { type: 'date' })}
          {field('time', 'Start time', { type: 'time' })}
          {field('timeZone', 'Time zone')}
        </div>
      </section>
      <section>
        <h2><Target /> Audience and goals</h2>
        <div className="fields">
          {field('audience', 'Audience', { placeholder: sample.audience })}
          {field('registrationGoal', 'Registration goal', { inputMode: 'numeric', placeholder: '100' })}
          {field('paidBudgetCents', 'Paid budget (USD)', { inputMode: 'decimal', placeholder: '4,000.00' })}
        </div>
        {editing && <p className="hint">Your channel choices and custom budgets will stay in place.
          If you kept the suggested split, it will follow the new paid budget.</p>}
      </section>
      <div className="submit-row">
        {error && <div role="alert">{error.message}{error.status === 409 && <a href=""> Reload draft</a>}</div>}
        {editing && <button disabled={pending} type="button" onClick={onCancel}>Cancel</button>}
        <button className="primary" disabled={pending}>
          {pending ? 'Saving…' : editing ? 'Save brief' : 'Get recommendations'} <ArrowRight size={18} />
        </button>
      </div>
    </form>
  </div>;
}
