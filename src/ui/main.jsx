import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ArrowRight, Check, Eye, EyeOff, GraduationCap, Landmark, LockKeyhole, LogOut, Megaphone, ShieldX } from 'lucide-react';
import { Planner } from './Planner.jsx';
import { request } from './api.js';
import './style.css';
import './campaign.css';

const sessionEvents = new BroadcastChannel('edmo-session');
sessionEvents.onmessage = () => window.location.replace('/');

function Brand() {
  return <div className="brand"><Landmark size={29} /> Connected University</div>;
}

const accounts = [
  { name: 'Marketing', email: 'marketing@example.edu', Icon: Megaphone },
  { name: 'Admissions advisor', email: 'advisor@example.edu', Icon: GraduationCap },
];

function SignIn() {
  const [account, setAccount] = useState(accounts[0]);
  const [visible, setVisible] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  async function submit(event) {
    event.preventDefault();
    setError('');
    setPending(true);
    try {
      const password = new FormData(event.target).get('password');
      await request('session', 'POST', { email: account.email, password });
      sessionEvents.postMessage('changed');
      window.location.replace('/planner');
    } catch (err) {
      setError(err.message);
      setPending(false);
    }
  }

  return <main className="signin">
    <section className="cover">
      <Brand />
      <div className="intro">
        <h1>Campaign<br />Planner</h1>
        <p>Plan outreach for university events and keep campaign drafts in one place.</p>
      </div>
    </section>
    <section className="login">
      <form onSubmit={submit}>
        <h2>Sign in</h2>
        <p>Choose a demo account to continue.</p>
        <fieldset disabled={pending}>
          <legend>Account</legend>
          {accounts.map(({ name, email, Icon }, i) =>
            <label className="account" key={email}>
              <input name="email" type="radio" value={email} checked={account.email === email}
                onChange={() => { setAccount(accounts[i]); setError(''); setVisible(false); }} />
              <Icon size={23} />
              <span>{name}<small>{email}</small></span>
              <span className="radio">{account.email === email && <Check size={14} strokeWidth={3} />}</span>
            </label>)}
        </fieldset>
        <label htmlFor="password">Password</label>
        <div className="password">
          <input key={account.email} id="password" name="password" type={visible ? 'text' : 'password'}
            placeholder="Enter account password" autoComplete="current-password" required disabled={pending} />
          <button className="icon" type="button" onClick={() => setVisible(!visible)}
            aria-label={visible ? 'Hide password' : 'Show password'}>{visible ? <EyeOff /> : <Eye />}</button>
        </div>
        {error && <p role="alert">{error}</p>}
        <button className="primary" disabled={pending}>{pending ? 'Signing in…' : 'Sign in'} <ArrowRight size={19} /></button>
      </form>
      <footer><LockKeyhole size={15} /> EDMO 360 <span>Demo workspace</span></footer>
    </section>
  </main>;
}

function App() {
  const [user, setUser] = useState();
  const [error, setError] = useState('');
  useEffect(() => {
    request('session').then(state => setUser(state.user)).catch(err => setError(err.message));
    const restore = event => { if (event.persisted) window.location.reload(); };
    window.addEventListener('pageshow', restore);
    return () => window.removeEventListener('pageshow', restore);
  }, []);
  async function logout() {
    try {
      await request('session', 'DELETE');
      sessionEvents.postMessage('changed');
      window.location.replace('/');
    } catch (err) { setError(err.message); }
  }
  if (error) return <main className="center"><p role="alert">{error}</p>
    <button onClick={() => window.location.reload()}>Reload</button></main>;
  if (user === undefined) return <main className="center" role="status">Loading workspace…</main>;
  if (!user) return <SignIn />;
  return <>
    <header><div className="wrap top"><Brand />
      <div className="identity">{user.email}</div>
      <button className="ghost" onClick={logout}><LogOut size={17} /> Sign out</button>
    </div></header>
    {user.role === 'marketing' ? <Planner /> :
      <main className="center denied">
        <ShieldX size={42} /><h1>Access denied</h1>
        <p>The campaign planner is available only to Marketing. You’re signed in as an Admissions advisor.</p>
        <button className="primary" onClick={logout}>Switch account</button>
      </main>}
  </>;
}
createRoot(document.getElementById('root')).render(<App />);
