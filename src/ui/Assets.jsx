import React, { useEffect, useState } from 'react';
import { FileText, Layout, ListChecks } from 'lucide-react';
import { channels } from '../planner/recommendations.js';
import { checkContent } from '../planner/review.js';
import { request } from './api.js';

const consent = { id: 'emailConsent', type: 'checkbox', label: 'I agree to receive email from Connected University.' };

export function Assets({ plan, setPlan, onBusy }) {
  const [editing, setEditing] = useState(null);
  const [content, setContent] = useState(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(null);
  const [message, setMessage] = useState('');

  useEffect(() => { onBusy(Boolean(editing) || pending); }, [editing, pending, onBusy]);
  useEffect(() => {
    if (!editing) return;
    const warn = event => { event.preventDefault(); event.returnValue = true; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [editing]);

  function begin(asset) {
    setEditing(asset.key);
    setContent(structuredClone(asset.content));
    setError(null);
    setMessage('');
  }
  function cancel() {
    setEditing(null);
    setContent(null);
    setError(null);
  }
  async function action(asset, operation) {
    setPending(true);
    setError(null);
    setMessage('');
    try {
      const suffix = operation === 'save' ? '' : '/' + operation;
      const updated = await request('plans/' + plan.id + '/assets/' + asset.key + suffix,
        operation === 'save' ? 'PATCH' : 'POST',
        { revision: plan.revision, version: asset.version, ...(operation === 'save' ? { content } : {}) });
      setPlan(updated);
      cancel();
      setMessage(operation === 'save' ? 'Draft saved.' : operation === 'approve' ? 'Asset approved.' : 'Draft regenerated.');
    } catch (err) {
      setError({ key: asset.key, message: err.message, status: err.status, issues: err.issues });
    } finally {
      setPending(false);
    }
  }

  function field(asset, name, label, value, change, limit, multiline = false) {
    const id = asset.key + '-' + name;
    const props = { id, value, disabled: pending, onChange: event => change(event.target.value) };
    return <div className="asset-input">
      <label htmlFor={id}>{label}</label>
      {multiline ? <textarea {...props} rows="4" /> : <input {...props} />}
      {limit && <small className={Array.from(value).length > limit ? 'invalid' : ''}>
        {Array.from(value).length} / {limit} characters
      </small>}
    </div>;
  }

  const approved = plan.assets.filter(asset => asset.approvedVersion === asset.version).length;
  return <section className="asset-section" aria-labelledby="drafts-title">
    <div className="asset-heading">
      <div>
        <h2 id="drafts-title">Generated drafts</h2>
        <p>Review and approve each asset. Changes clear its approval.</p>
      </div>
      <span>{approved} of {plan.assets.length} approved</span>
    </div>
    <p role="status" className="success">{message}</p>
    <div className="asset-list">
      {plan.assets.map(asset => {
        const { key, version } = asset;
        const value = editing === key ? content : asset.content;
        const Icon = key === 'landing' ? Layout : key === 'form' ? ListChecks : FileText;
        const label = key === 'landing' ? 'Landing page' : key === 'form' ? 'Registration form' : channels[key]?.label + ' ad';
        const approved = asset.approvedVersion === version;
        const issues = checkContent(key, value);
        const edit = editing === key;
        const otherEditing = editing && !edit;
        const set = (name, text) => setContent({ ...content, [name]: text });
        const formField = id => value.fields.find(item => item.id === id);
        const changeLabel = (id, label) => setContent({ ...content,
          fields: content.fields.map(item => item.id === id ? { ...item, label } : item) });
        return <article className="asset" key={key} aria-labelledby={key + '-heading'}>
          <div className="asset-label"><Icon size={20} /><h3 id={key + '-heading'}>{label}</h3>
            <span className={approved ? 'asset-approved' : ''}>{approved ? 'Approved' : 'Draft'} · v{version}</span></div>
          {edit ? <div className="asset-editor">
            {key === 'landing' ? <>
              {field(asset, 'title', 'Title', value.title, text => set('title', text))}
              {field(asset, 'body', 'Body', value.body, text => set('body', text), null, true)}
              {field(asset, 'cta', 'Call to action', value.cta, text => set('cta', text))}
            </> : key === 'form' ? <>
              {field(asset, 'title', 'Form title', value.title, text => set('title', text))}
              {['name', 'email'].map(id => field(asset, id, id === 'name' ? 'Name field label' : 'Email field label',
                formField(id).label, text => changeLabel(id, text)))}
              <label className="consent-toggle"><input type="checkbox" checked={Boolean(formField('emailConsent'))}
                disabled={pending} onChange={event => set('fields', event.target.checked
                  ? [...value.fields, consent] : value.fields.filter(item => item.id !== 'emailConsent'))} />
                Include email consent checkbox</label>
              {formField('emailConsent') && field(asset, 'consent', 'Consent label', formField('emailConsent').label,
                text => changeLabel('emailConsent', text), null, true)}
            </> : <>
              {field(asset, 'headline', 'Headline', value.headline, text => set('headline', text), channels[key].headline)}
              {field(asset, 'description', 'Description', value.description, text => set('description', text), channels[key].description, true)}
            </>}
          </div> : key === 'landing' ? <>
            <strong>{value.title}</strong><p>{value.body}</p><div className="asset-cta">{value.cta}</div>
          </> : key === 'form' ? <>
            <strong>{value.title}</strong>
            <ul className="asset-fields">{value.fields.map(item => <li key={item.id}>
              {item.label} <small>{item.type === 'checkbox' ? 'Consent checkbox' : item.type === 'email' ? 'Email field' : 'Text field'}</small>
            </li>)}</ul>
          </> : <><strong>{value.headline}</strong><p>{value.description}</p></>}
          {issues.length > 0 && <div className="asset-issues">
            <strong>Checks to resolve</strong><ul>{issues.map(issue => <li key={issue}>{issue}</li>)}</ul>
          </div>}
          {error?.key === key && <div role="alert" className="invalid asset-error">
            {error.message} {error.status === 409 && <a href="">Reload plan</a>}
            {error.issues?.length > 0 && <ul>{error.issues.map(issue => <li key={issue}>{issue}</li>)}</ul>}
          </div>}
          <div className="asset-actions">
            {edit ? <>
              <button type="button" onClick={cancel} disabled={pending}>Cancel</button>
              <button type="button" className="primary" onClick={() => action(asset, 'save')} disabled={pending}>
                {pending ? 'Saving…' : 'Save draft'}
              </button>
            </> : <>
              <button type="button" onClick={() => begin(asset)} disabled={pending || Boolean(otherEditing)}
                aria-label={'Edit ' + label}>Edit</button>
              <button type="button" onClick={() => action(asset, 'regenerate')} disabled={pending || Boolean(otherEditing)}
                aria-label={'Regenerate ' + label}>Regenerate</button>
              <button type="button" className="primary" onClick={() => action(asset, 'approve')}
                disabled={pending || Boolean(otherEditing) || approved} aria-label={'Approve ' + label}>
                {approved ? 'Approved' : 'Approve'}
              </button>
            </>}
          </div>
        </article>;
      })}
    </div>
  </section>;
}
