import React, { useEffect, useRef, useState } from 'react';
import { CheckCircle2 } from 'lucide-react';
import { launchSummary, requiredKeys } from '../planner/review.js';
import { channels } from '../planner/recommendations.js';
import { request } from './api.js';
import { timestamp, usd } from './format.js';

function Summary({ summary }) {
  const { channels, versions, spendCents } = summary;
  return <ul className="launch-summary">
    {channels.map(channel => <li key={channel.id}>
      <span>{channel.label} ad <small>v{versions[channel.id]}</small></span>
      <strong>{usd(channel.budgetCents)}</strong>
    </li>)}
    <li>Landing page <small>v{versions.landing}</small></li>
    <li>Registration form <small>v{versions.form}</small></li>
    <li><strong>Planned spend</strong><strong>{usd(spendCents)}</strong></li>
  </ul>;
}

export function Launch({ plan, setPlan, busy }) {
  const dialog = useRef(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(null);
  const summary = launchSummary(plan);
  const keys = requiredKeys(plan.totals.channels);
  const ready = keys.length === plan.assets.length && keys.every(key =>
    plan.assets.some(asset => asset.key === key && asset.approvedVersion === asset.version));

  async function confirm() {
    setPending(true);
    setError(null);
    try {
      const launched = await request('plans/' + plan.id + '/launch', 'POST', {
        revision: plan.revision, versions: summary.versions, confirmed: true,
      });
      setPlan(launched);
    } catch (err) {
      setError(err);
      setPending(false);
    }
  }

  return <section className="launch-panel">
    <div>
      <h2>Simulated launch</h2>
      <p>{ready ? 'Review the final spend and assets before confirming.' : 'Approve every asset to unlock launch.'}</p>
    </div>
    <button className="primary" disabled={!ready || busy || pending}
      onClick={() => { setError(null); dialog.current.showModal(); }}>Review launch</button>
    <dialog className="launch-dialog" ref={dialog} aria-labelledby="confirm-title"
      onCancel={event => { if (pending) event.preventDefault(); }}>
      <h2 id="confirm-title">Confirm simulated launch</h2>
      <p>{plan.title} · Revision {plan.revision}</p>
      <Summary summary={summary} />
      <p>This locks the plan and its assets. No ads will be published or money spent.</p>
      {error && <p role="alert">{error.message} <a href="">Reload plan</a></p>}
      <div className="plan-actions">
        <button disabled={pending} onClick={() => dialog.current.close()}>Cancel</button>
        <button className="primary" disabled={pending || error?.status === 409} onClick={confirm}>
          {pending ? 'Launching…' : 'Confirm launch'}
        </button>
      </div>
    </dialog>
  </section>;
}

export function Receipt({ plan }) {
  const { receipt } = plan;
  const heading = useRef(null);
  useEffect(() => {
    heading.current.focus({ preventScroll: true });
    window.scrollTo(0, 0);
  }, []);
  return <section className="receipt">
    <div className="receipt-status"><CheckCircle2 size={19} /> Simulated launch complete</div>
    <h1 ref={heading} tabIndex={-1}>{plan.title}</h1>
    <p>Revision {receipt.revision} · {receipt.actor} · <time dateTime={receipt.time}>
      {timestamp(receipt.time)}</time></p>
    <h2>What went live</h2>
    <Summary summary={receipt} />
    <p>This receipt is read-only. No ads were published or money spent.</p>
  </section>;
}

const actions = {
  'plan.created': 'Draft created', 'plan.renamed': 'Draft renamed',
  'brief.created': 'Brief created', 'brief.edited': 'Brief edited',
  'option.selected': 'Channel selected', 'option.deselected': 'Channel removed',
  'option.budget': 'Budget changed', 'plan.approved': 'Plan approved',
  'asset.edited': 'Asset edited', 'asset.regenerated': 'Asset regenerated',
  'asset.approved': 'Asset approved', 'plan.launched': 'Simulated launch confirmed',
};

export function History({ plan }) {
  const [open, setOpen] = useState(false);
  const [events, setEvents] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!open) return;
    let active = true;
    setError('');
    setEvents(null);
    request('plans/' + plan.id + '/audit')
      .then(rows => { if (active) setEvents(rows); })
      .catch(err => { if (active) setError(err.message); });
    return () => { active = false; };
  }, [open, plan]);

  return <details className="history" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>Activity history</summary>
    {error && <p role="alert">{error} Close and reopen history to retry.</p>}
    {!events && !error && <p role="status">Loading history…</p>}
    <ol>{events?.map((event, index) => {
      const target = channels[event.target]?.label ?? { landing: 'Landing page', form: 'Registration form' }[event.target];
      return <li key={index}>
        <div><strong>{actions[event.action] ?? event.action}</strong>{target && ' · ' + target}
          {event.assetVersion && ' v' + event.assetVersion}
          <small>{event.actor} · Revision {event.revision}</small>
        </div>
        <time dateTime={event.time}>{timestamp(event.time)}</time>
      </li>;
    })}</ol>
  </details>;
}
