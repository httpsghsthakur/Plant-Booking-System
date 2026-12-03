import React, { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { apiFetch } from '../../lib/api';
import { useAuth } from '../../context/AuthContext';

export function LoginPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { refreshSession } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [totpCode, setTotpCode] = useState('');
  const [needsMfa, setNeedsMfa] = useState(false);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      const res = await apiFetch<{ user: { isStaff: boolean } }>('/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password, ...(needsMfa ? { totpCode } : {}) }),
      });
      await refreshSession();
      const redirect = searchParams.get('redirect');
      navigate(res.user.isStaff ? '/admin' : (redirect || '/account'));
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Login failed';
      if (msg.includes('MFA')) setNeedsMfa(true);
      setError(msg);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="max-w-md mx-auto px-4 py-14">
      <form onSubmit={handleSubmit} className="bg-white rounded-2xl border border-[#214B35]/15 p-6 sm:p-8 space-y-4">
        <h1 className="text-2xl font-bold text-[#214B35]">Sign In</h1>
        {error && <div className="p-3 rounded-lg bg-red-50 text-red-800 text-sm">{error}</div>}
        <div>
          <label className="block text-sm font-medium mb-1">Email</label>
          <input
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="w-full px-3 py-2 rounded-lg border border-[#214B35]/25 text-sm"
          />
        </div>
        <div>
          <label className="block text-sm font-medium mb-1">Password</label>
          <input
            type="password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="w-full px-3 py-2 rounded-lg border border-[#214B35]/25 text-sm"
          />
        </div>
        {needsMfa && (
          <div>
            <label className="block text-sm font-medium mb-1">Authenticator MFA Code</label>
            <input
              type="text"
              required
              value={totpCode}
              onChange={(e) => setTotpCode(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-[#214B35]/25 text-sm"
            />
          </div>
        )}
        <button
          type="submit"
          disabled={submitting}
          className="w-full py-2.5 rounded-lg bg-[#214B35] text-white font-semibold hover:bg-[#1a3c2a] disabled:opacity-60"
        >
          {submitting ? 'Signing in...' : 'Sign In'}
        </button>
        <div className="flex justify-between text-xs text-[#214B35]">
          <Link to="/forgot-password" className="hover:underline">Forgot password?</Link>
          <Link to="/register" className="hover:underline">Create account</Link>
        </div>
      </form>
    </div>
  );
}

export function RegisterPage() {
  const navigate = useNavigate();
  const [form, setForm] = useState({ fullName: '', email: '', mobile: '', password: '' });
  const [error, setError] = useState('');
  const [devToken, setDevToken] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      const res = await apiFetch<{ devVerificationToken?: string }>('/auth/register', {
        method: 'POST',
        body: JSON.stringify(form),
      });
      if (res.devVerificationToken) {
        setDevToken(res.devVerificationToken);
      } else {
        navigate('/login');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Registration failed');
    }
  };

  return (
    <div className="max-w-md mx-auto px-4 py-14">
      <form onSubmit={handleSubmit} className="bg-white rounded-2xl border border-[#214B35]/15 p-6 sm:p-8 space-y-4">
        <h1 className="text-2xl font-bold text-[#214B35]">Create Customer Account</h1>
        {error && <div className="p-3 rounded-lg bg-red-50 text-red-800 text-sm">{error}</div>}
        {devToken ? (
          <div className="p-4 rounded-lg bg-emerald-50 text-emerald-900 text-sm space-y-2">
            <p className="font-semibold">Account created!</p>
            <p>Verify your email to continue:</p>
            <Link
              to={`/verify-email?token=${devToken}`}
              className="inline-block px-3 py-1.5 rounded bg-[#214B35] text-white font-medium"
            >
              Verify Email Now
            </Link>
          </div>
        ) : (
          <>
            <div>
              <label className="block text-sm font-medium mb-1">Full Name</label>
              <input
                type="text"
                required
                value={form.fullName}
                onChange={(e) => setForm({ ...form, fullName: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-[#214B35]/25 text-sm"
              />
            </div>
            <div>
              <label className="block text-sm font-medium mb-1">Email Address</label>
              <input
                type="email"
                required
                value={form.email}
                onChange={(e) => setForm({ ...form, email: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-[#214B35]/25 text-sm"
              />
            </div>
            <div>
              <label className="block text-sm font-medium mb-1">Mobile Number</label>
              <input
                type="tel"
                required
                value={form.mobile}
                onChange={(e) => setForm({ ...form, mobile: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-[#214B35]/25 text-sm"
              />
            </div>
            <div>
              <label className="block text-sm font-medium mb-1">Password (min 8 chars)</label>
              <input
                type="password"
                required
                minLength={8}
                value={form.password}
                onChange={(e) => setForm({ ...form, password: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-[#214B35]/25 text-sm"
              />
            </div>
            <button
              type="submit"
              className="w-full py-2.5 rounded-lg bg-[#214B35] text-white font-semibold hover:bg-[#1a3c2a]"
            >
              Register
            </button>
          </>
        )}
      </form>
    </div>
  );
}

export function VerifyEmailPage() {
  const [params] = useSearchParams();
  const [status, setStatus] = useState<'idle' | 'done' | 'error'>('idle');
  const [message, setMessage] = useState('');
  const token = params.get('token') ?? '';

  const verify = async () => {
    try {
      await apiFetch('/auth/verify-email', {
        method: 'POST',
        body: JSON.stringify({ token }),
      });
      setStatus('done');
      setMessage('Email verified successfully. You can now sign in.');
    } catch (err) {
      setStatus('error');
      setMessage(err instanceof Error ? err.message : 'Verification failed.');
    }
  };

  return (
    <div className="max-w-md mx-auto px-4 py-14">
      <div className="bg-white rounded-2xl border border-[#214B35]/15 p-6 space-y-4 text-center">
        <h1 className="text-xl font-bold text-[#214B35]">Email Verification</h1>
        {status === 'idle' && (
          <button
            type="button"
            onClick={verify}
            className="px-5 py-2.5 rounded-lg bg-[#214B35] text-white font-semibold"
          >
            Confirm Email Verification
          </button>
        )}
        {message && <p className="text-sm">{message}</p>}
        {status === 'done' && (
          <Link to="/login" className="inline-block text-sm font-semibold text-[#214B35] underline">
            Go to Sign In
          </Link>
        )}
      </div>
    </div>
  );
}

export function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [done, setDone] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    await apiFetch('/auth/forgot-password', { method: 'POST', body: JSON.stringify({ email }) });
    setDone(true);
  };

  return (
    <div className="max-w-md mx-auto px-4 py-14">
      <form onSubmit={submit} className="bg-white rounded-2xl border border-[#214B35]/15 p-6 space-y-4">
        <h1 className="text-xl font-bold text-[#214B35]">Forgot Password</h1>
        {done ? (
          <p className="text-sm text-emerald-800">If an account exists for that email, reset instructions have been issued.</p>
        ) : (
          <>
            <input
              type="email"
              required
              placeholder="Enter your email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-[#214B35]/25 text-sm"
            />
            <button type="submit" className="w-full py-2.5 rounded-lg bg-[#214B35] text-white font-semibold">
              Send Reset Link
            </button>
          </>
        )}
      </form>
    </div>
  );
}
