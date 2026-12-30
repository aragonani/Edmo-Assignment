import React, { useEffect, useMemo, useState } from 'react';
import { BriefcaseBusiness, CalendarDays, Check, CloudCheck, CircleAlert, CloudUpload, Infinity,
  MousePointerClick, Pencil, Search, Users } from 'lucide-react';
import { budgetError, parseDollars } from '../planner/brief.js';
import { estimate, summarize } from '../planner/recommendations.js';
import { request } from './api.js';
import { Assets } from './Assets.jsx';

const icons = { google: Search, meta: Infinity, linkedin: BriefcaseBusiness, retargeting: MousePointerClick };
const money = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 0 });
const usd = cents => money.format(cents / 100);
const count = number => number.toLocaleString('en-US');

function useChannelEdits(plan, setPlan) {
  const [rows, setRows] = useState(() => plan.options.map(option => ({
    ...option, dollars: String(option.budgetCents / 100),
  })));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const [immediate, setImmediate] = useState(false);

  const changes = useMemo(() => rows.flatMap(({ id, budgetCents, selected }, i) => {
    const saved = plan.options[i];
    if (selected === saved.selected && budgetCents === saved.budgetCents) return [];
    return [{ id, budgetCents, selected }];
  }), [rows, plan.options]);
  const invalid = rows.some(row => row.budgetCents === null);
  const pending = saving || changes.length > 0;

  // Keep just one write in flight. Newer edits stay local until its revision comes back.
  useEffect(() => {
    if (saving || error || invalid || !changes.length) return;
    const timer = setTimeout(async () => {
      setSaving(true);
      try {
        const result = await request('plans/' + plan.id, 'PATCH', { revision: plan.revision, options: changes });
        setPlan(result);
      } catch (err) { setError(err); }
      finally { setSaving(false); }
    }, immediate ? 0 : 450);
    return () => clearTimeout(timer);
  }, [changes, immediate, invalid, saving, error, plan.id, plan.revision, setPlan]);

  useEffect(() => {
    if (!pending) return;
    const warn = event => { event.preventDefault(); event.returnValue = true; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [pending]);

  function change(id, patch) {
    setRows(items => items.map(row => row.id === id ? { ...row, ...patch } : row));
    setImmediate('selected' in patch);
    if (error?.status !== 409) setError(null);
  }
  return { rows, change, flush: () => setImmediate(true), pending, invalid, error, retry: () => setError(null) };
}

function Channel({ row, change, flush }) {
  const { id, label, selected, target, reason, costCents, budgetCents, dollars } = row;
  const Icon = icons[id];
  const invalid = budgetCents === null;
  return <div className={'channel' + (selected ? ' chosen' : '')}>
    <label className="channel-pick">
      <input type="checkbox" checked={selected} onChange={e => change(id, { selected: e.target.checked })} />
      <span className={'channel-icon ' + id}><Icon size={20} /></span>
      {label}
    </label>
    <div className="channel-copy">
      <p><strong>Audience</strong> {target}</p>
      <p><strong>Why</strong> {reason}</p>
    </div>
    <div className="allocation">
      <div>
        <label htmlFor={id}>Budget</label>
        <div className="dollars"><span>$</span>
          <input id={id} inputMode="decimal" value={dollars} aria-label={label + ' budget'}
            aria-invalid={invalid} aria-describedby={invalid ? id + '-error' : undefined}
            onChange={e => {
              const dollars = e.target.value.replace(/^\s*\$/, '');
              change(id, { dollars, budgetCents: parseDollars(dollars) });
            }}
            onBlur={flush} onKeyDown={e => { if (e.key === 'Enter') e.target.blur(); }} />
        </div>
      </div>
      <div><span>Cost per registration</span><strong>{usd(costCents)}</strong></div>
      <div><span>Est. registrations</span>
        <strong data-testid={id + '-estimate'}>{invalid ? '—' : count(estimate(row))}</strong></div>
    </div>
    {invalid && <small className="invalid" id={id + '-error'}>{budgetError}</small>}
  </div>;
}

function Forecast({ brief, rows }) {
  const selected = rows.filter(option => option.selected);
  if (selected.some(option => option.budgetCents === null)) {
    return <div className="forecast totals-warning" role="status">
      <CircleAlert size={18} /> Fix the selected budget to see your forecast.
    </div>;
  }
  const { spendCents, registrations, remainingCents, gap } = summarize(brief, selected);
  const { registrationGoal, paidBudgetCents } = brief;
  const over = remainingCents < 0;
  return <section className="forecast" aria-label="Selected forecast" aria-live="polite">
    <div className="forecast-heading"><h2>Plan forecast</h2><span>{selected.length} selected</span></div>
    <div className="measures">
      <div className="metric">
        <span>Est. registrations</span>
        <p data-testid="registration-total"><strong>{count(registrations)}</strong> of {count(registrationGoal)}</p>
        <progress aria-label="Registration goal" value={Math.min(registrations, registrationGoal)} max={registrationGoal} />
        <div className={gap ? 'caution' : 'met'}>
          {gap ? count(gap) + ' short of goal' : <><Check size={16} /> Goal met</>}
        </div>
      </div>
      <div className={'metric' + (over ? ' over' : '')}>
        <span>Selected spend</span>
        <p data-testid="spend-total"><strong>{usd(spendCents)}</strong> of {usd(paidBudgetCents)}</p>
        <progress aria-label="Budget used" value={over ? 1 : spendCents} max={over || !paidBudgetCents ? 1 : paidBudgetCents} />
        <div className={over ? 'caution' : ''}>
          {over && <CircleAlert size={15} />}{usd(Math.abs(remainingCents))}{over ? ' over budget' : ' left'}
        </div>
      </div>
    </div>
    <p className="explanation">Estimates use each selected budget divided by its cost per registration, rounded down.
      Rates are illustrative.</p>
  </section>;
}

function SaveState({ error, retry, pending, invalid }) {
  if (error) return <div className="save-error" role="alert">
    {error.message} {error.status === 409 ? <a href="">Reload draft</a> : <button onClick={retry}>Retry save</button>}
  </div>;
  if (invalid) return <span className="invalid" role="status">Correct budgets to save</span>;
  return <span className="save-status" role="status">
    {pending ? <><CloudUpload size={17} /> Saving…</> : <><CloudCheck size={17} /> All changes saved</>}
  </span>;
}

export function Recommendations({ plan, setPlan, edit }) {
  const edits = useChannelEdits(plan, setPlan);
  const [editingPlan, setEditingPlan] = useState(false);
  const [approving, setApproving] = useState(false);
  const [approvalError, setApprovalError] = useState(null);
  const [reviewingAsset, setReviewingAsset] = useState(false);
  const { brief } = plan;
  const locked = plan.status === 'approved' && !editingPlan;
  const selected = edits.rows.filter(row => row.selected).length;
  async function approvePlan() {
    setApproving(true);
    setApprovalError(null);
    try {
      const result = await request('plans/' + plan.id + '/approve', 'POST', { revision: plan.revision });
      setPlan(result);
      setEditingPlan(false);
    } catch (error) {
      setApprovalError(error);
    } finally {
      setApproving(false);
    }
  }
  const when = new Date(brief.startsAt).toLocaleString('en-US', {
    year: 'numeric', month: 'short', day: 'numeric',
    hour: 'numeric', minute: '2-digit', timeZone: brief.timeZone, timeZoneName: 'short',
  });
  return <>
    <div className="page-heading campaign-heading">
      <div>
        <h1>{plan.title}</h1>
        <div className="metadata">
          <span><CalendarDays size={16} /> {when}</span>
          <span><Users size={16} /> {brief.audience}</span>
        </div>
      </div>
      <button onClick={edit} disabled={locked || approving || edits.pending || edits.invalid || Boolean(edits.error)}>
        <Pencil size={16} /> Edit brief
      </button>
    </div>
    <div className="plan-layout">
      <aside><Forecast brief={brief} rows={edits.rows} /></aside>
      <section className="options">
        <div className="options-title"><h2>Recommendations</h2><SaveState {...edits} /></div>
        <p>{locked ? 'This plan is approved. Edit the plan to change its brief or channels.' :
          'Select channels and edit their budgets to compare the forecast with your goal.'}</p>
        <fieldset className="channels" disabled={locked || approving}>
          {edits.rows.map(row => <Channel key={row.id} row={row} change={edits.change} flush={edits.flush} />)}
        </fieldset>
        {approvalError && <p role="alert">{approvalError.message} {approvalError.status === 409 && <a href="">Reload plan</a>}</p>}
        <div className="plan-actions">
          {locked
            ? <button type="button" disabled={reviewingAsset} onClick={() => setEditingPlan(true)}>Edit plan</button>
            : <>
              {editingPlan && <button type="button" disabled={edits.pending || Boolean(edits.error)}
                onClick={() => setEditingPlan(false)}>Cancel</button>}
              {plan.status === 'draft' && <button className="primary" type="button" onClick={approvePlan}
                disabled={!selected || edits.pending || edits.invalid || Boolean(edits.error) || approving}>
                {approving ? 'Generating drafts…' : 'Approve plan & generate drafts'}
              </button>}
            </>}
        </div>
        {!locked && plan.status === 'draft' && !selected && <p className="hint">Select at least one channel to approve the plan.</p>}
        {editingPlan && <p className="hint">Changing the plan will require a new approval and generate fresh drafts.</p>}
        {locked && <Assets plan={plan} setPlan={setPlan} onBusy={setReviewingAsset} />}
      </section>
    </div>
  </>;
}
