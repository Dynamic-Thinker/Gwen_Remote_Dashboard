import { FormEvent, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { LockKeyhole, UserRound, Eye, EyeOff } from 'lucide-react';
import { useAuth } from '../auth/AuthProvider';

export function LoginPage() {
  const { login } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError('');
    setBusy(true);
    try {
      await login(username.trim(), password);
      const destination = (location.state as { from?: string } | null)?.from || '/devices/portico';
      navigate(destination, { replace: true });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to sign in.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="login-screen">
      <div className="login-brand">
        <div className="brand-mark large">G</div>
        <div><h1>GWEN HOME</h1><p>Smart Home Dashboard</p></div>
      </div>
      <form className="login-card" onSubmit={submit}>
        <div className="login-icon"><LockKeyhole size={23} /></div>
        <h2>Welcome back</h2>
        <p className="muted login-subtitle">Sign in to manage your home.</p>
        <label className="field-label" htmlFor="username">Username</label>
        <div className="input-wrap"><UserRound size={17} /><input id="username" autoComplete="username" value={username} onChange={e => setUsername(e.target.value)} placeholder="Enter username" required /></div>
        <label className="field-label" htmlFor="password">Password</label>
        <div className="input-wrap"><LockKeyhole size={17} /><input id="password" type={showPassword ? 'text' : 'password'} autoComplete="current-password" value={password} onChange={e => setPassword(e.target.value)} placeholder="Enter password" required /><button type="button" className="reveal-button" onClick={() => setShowPassword(v => !v)} aria-label={showPassword ? 'Hide password' : 'Show password'}>{showPassword ? <EyeOff size={17} /> : <Eye size={17} />}</button></div>
        {error && <div className="form-error" role="alert">{error}</div>}
        <button className="primary-button login-submit" disabled={busy || !username || !password}>{busy ? 'Signing in…' : 'Sign in'}</button>
        <p className="login-footnote">Private access · Owner account only</p>
      </form>
      <p className="login-copyright">GWEN HOME · SMART HOME CONTROL</p>
    </div>
  );
}
