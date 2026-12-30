import React, { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, FileText, Pencil, FolderOpen, Plus, FilePlus2 } from 'lucide-react';
import { request } from './api.js';
import { Brief } from './Brief.jsx';
import { Recommendations } from './Recommendations.jsx';
import { History, Receipt } from './Launch.jsx';
import { timestamp } from './format.js';

function Campaigns() {
  const [drafts, setDrafts] = useState(null);
  const [editing, setEditing] = useState(null);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState('');
  const [pending, setPending] = useState(false);
  const name = useRef(null);

  useEffect(() => {
    request('plans').then(setDrafts).catch(err => setError(err.message));
  }, []);
  useEffect(() => {
    if (editing) {
      name.current.focus();
      name.current.select();
    }
  }, [editing]);

  function edit(draft) {
    setError('');
    setSaved('');
    setEditing(draft);
  }
  async function save(event) {
    event.preventDefault();
    setPending(true);
    setError('');
    try {
      const draft = await request(editing.id ? 'plans/' + editing.id : 'plans', editing.id ? 'PATCH' : 'POST',
        { title: name.current.value, revision: editing.revision });
      setDrafts(list => [draft, ...list.filter(d => d.id !== draft.id)]);
      setSaved(editing.id ? 'Draft renamed.' : 'Draft saved.');
      setEditing(null);
    } catch (err) { setError(err.message); }
    finally { setPending(false); }
  }

  return <main className="wrap workspace">
    <div className="page-heading">
      <div><h1>Campaign planner</h1>
        <p>Create a brief, continue a draft or review a launch receipt.</p></div>
      <a className="primary-link" href="/planner/new"><Plus size={19} /> New campaign</a>
    </div>
    <div className="list-heading">
      <h2>Saved campaigns</h2>
      <button className="quiet" type="button" disabled={pending || !drafts} onClick={() => edit({})}>
        <FilePlus2 size={17} /> Quick draft
      </button>
    </div>
    {editing && <form key={editing.id ?? 'new'} className="composer" onSubmit={save}>
      <label htmlFor="title">{editing.id ? 'Rename draft' : 'Campaign name'}</label>
      <div className="controls">
        <input id="title" ref={name} defaultValue={editing.title} required maxLength={120}
          placeholder="Save a name now and complete the brief later" disabled={pending} />
        <button className="primary" disabled={pending}>{pending ? 'Saving…' : editing.id ? 'Save changes' : 'Save draft'}</button>
        <button type="button" disabled={pending} onClick={() => edit(null)}>Cancel</button>
      </div>
    </form>}
    {error && <p role="alert">{error} <a href="/planner">Reload</a></p>}
    <span className="success" role="status">{saved}</span>
    {!drafts && !error && <p role="status">Loading drafts…</p>}
    {drafts?.length === 0 && <div className="empty"><FolderOpen size={32} /><p>Your first draft will appear here.</p></div>}
    <ul className="drafts">{drafts?.map(draft => <li key={draft.id}>
      <FileText />
      <div><a href={'/planner/' + draft.id}>{draft.title}</a>
        <small>Updated {timestamp(draft.updatedAt)}</small>
      </div>
      {draft.status !== 'launched' && <button type="button" className="quiet" onClick={() => edit(draft)} disabled={pending}
        aria-label={'Rename ' + draft.title}><Pencil size={15} /> Rename</button>}
      <a className="open-plan" href={'/planner/' + draft.id}>
        {draft.status === 'launched' ? 'View receipt' : draft.selectedCount === null ? 'Complete brief' : 'View plan'} <ArrowRight size={16} />
      </a>
    </li>)}</ul>
  </main>;
}

function Campaign({ id }) {
  const [plan, setPlan] = useState(null);
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (id !== 'new') request('plans/' + id).then(setPlan).catch(err => setError(err.message));
  }, [id]);

  function showPlan(saved) {
    window.history.replaceState(null, '', '/planner/' + saved.id);
    setPlan(saved);
    setEditing(false);
    window.scrollTo(0, 0);
  }

  return <main className="wrap workspace campaign">
    <a className="back" href="/planner"><ArrowLeft size={16} /> All campaigns</a>
    {error ? <p role="alert">{error} <a href="">Reload</a></p>
      : !plan && id !== 'new' ? <p role="status">Loading campaign…</p>
      : plan?.receipt ? <Receipt plan={plan} />
      : !plan?.brief || editing
        ? <Brief plan={plan} onCancel={() => setEditing(false)} onSaved={showPlan} />
        : <Recommendations plan={plan} setPlan={setPlan} edit={() => setEditing(true)} />}
    {plan && <History plan={plan} />}
  </main>;
}

export function Planner() {
  const id = window.location.pathname.match(/^\/planner\/([^/]+)\/?$/)?.[1];
  return id ? <Campaign id={id} /> : <Campaigns />;
}
