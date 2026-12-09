import React, { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Lock, ShieldCheck, Sprout } from 'lucide-react';
import { apiFetch } from '../../lib/api';
import { supabaseRecoverPassword, supabaseSignIn, supabaseSignUp } from '../../lib/supabase';
import { useAuth } from '../../context/AuthContext';

export function LoginPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { t } = useTranslation();
  const { refreshSession } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      await supabaseSignIn(email, password);
      await refreshSession();
      const sessionData = await apiFetch<{ user: { isStaff: boolean } | null }>('/auth/session');
      const redirect = searchParams.get('redirect');
      navigate(sessionData.user?.isStaff ? '/admin' : redirect || '/account');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Login failed');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="max-w-md mx-auto px-4 py-14">
      <div className="bg-white rounded-2xl border border-stone-200/90 shadow-sm p-7 sm:p-8 space-y-6">
        <div className="text-center space-y-2">
          <div className="w-12 h-12 rounded-2xl bg-[#E7F2EA] text-[#14452B] flex items-center justify-center mx-auto">
            <Lock className="w-6 h-6" />
          </div>
          <h1 className="text-2xl font-extrabold text-[#17231C]">{t('auth.signInTitle')}</h1>
          <p className="text-xs text-[#17231C]/65">{t('auth.signInSub')}</p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          {error && (
            <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-800 text-xs font-medium">
              {error}
            </div>
          )}
          <div>
            <label className="block text-xs font-bold uppercase tracking-wider text-[#17231C]/70 mb-1.5">
              {t('auth.email')}
            </label>
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-xl bg-[#F6F4EC] border border-stone-200 text-sm focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#14452B]"
            />
          </div>
          <div>
            <label className="block text-xs font-bold uppercase tracking-wider text-[#17231C]/70 mb-1.5">
              {t('auth.password')}
            </label>
            <input
              type="password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-xl bg-[#F6F4EC] border border-stone-200 text-sm focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#14452B]"
            />
          </div>
          <button
            type="submit"
            disabled={submitting}
            className="w-full py-3 rounded-xl bg-[#14452B] text-white font-bold text-sm hover:bg-[#0F3822] disabled:opacity-60 transition-colors"
          >
            {submitting ? t('auth.signingIn') : t('auth.signIn')}
          </button>
        </form>

        <div className="flex justify-between text-xs font-semibold text-[#14452B] pt-2 border-t border-stone-200">
          <Link to="/forgot-password" className="hover:underline">{t('auth.forgot')}</Link>
          <Link to="/register" className="hover:underline">{t('auth.createLink')}</Link>
        </div>
      </div>
    </div>
  );
}

export function RegisterPage() {
  const navigate = useNavigate();
  const { t } = useTranslation();
  const { refreshSession } = useAuth();
  const [form, setForm] = useState({ fullName: '', email: '', mobile: '', password: '' });
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [confirmMessage, setConfirmMessage] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      const res = await supabaseSignUp(form);
      if (res.hasSession) {
        await refreshSession();
        navigate('/account');
      } else {
        setConfirmMessage(`Account created for ${res.email}! Check your email to confirm, then sign in.`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Registration failed');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="max-w-md mx-auto px-4 py-14">
      <div className="bg-white rounded-2xl border border-stone-200/90 shadow-sm p-7 sm:p-8 space-y-6">
        <div className="text-center space-y-2">
          <div className="w-12 h-12 rounded-2xl bg-[#E7F2EA] text-[#14452B] flex items-center justify-center mx-auto">
            <Sprout className="w-6 h-6" />
          </div>
          <h1 className="text-2xl font-extrabold text-[#17231C]">{t('auth.registerTitle')}</h1>
          <p className="text-xs text-[#17231C]/65">{t('auth.registerSub')}</p>
        </div>

        {error && (
          <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-800 text-xs font-medium">
            {error}
          </div>
        )}

        {confirmMessage ? (
          <div className="p-5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-sm space-y-3 text-center">
            <ShieldCheck className="w-7 h-7 mx-auto text-emerald-700" />
            <p className="text-xs">{confirmMessage}</p>
            <Link to="/login" className="inline-block px-4 py-2 rounded-xl bg-[#14452B] text-white text-xs font-bold">
              {t('auth.signInArrow')}
            </Link>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-3.5">
            <div>
              <label className="block text-xs font-bold uppercase tracking-wider text-[#17231C]/70 mb-1">
                {t('auth.fullName')}
              </label>
              <input type="text" required value={form.fullName} onChange={(e) => setForm({ ...form, fullName: e.target.value })} className="w-full px-3.5 py-2.5 rounded-xl bg-[#F6F4EC] border border-stone-200 text-sm" />
            </div>
            <div>
              <label className="block text-xs font-bold uppercase tracking-wider text-[#17231C]/70 mb-1">
                {t('auth.email')}
              </label>
              <input type="email" required value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} className="w-full px-3.5 py-2.5 rounded-xl bg-[#F6F4EC] border border-stone-200 text-sm" />
            </div>
            <div>
              <label className="block text-xs font-bold uppercase tracking-wider text-[#17231C]/70 mb-1">
                {t('auth.mobile')}
              </label>
              <input type="tel" required value={form.mobile} onChange={(e) => setForm({ ...form, mobile: e.target.value })} className="w-full px-3.5 py-2.5 rounded-xl bg-[#F6F4EC] border border-stone-200 text-sm" />
            </div>
            <div>
              <label className="block text-xs font-bold uppercase tracking-wider text-[#17231C]/70 mb-1">
                {t('auth.password')}
              </label>
              <input type="password" required minLength={8} value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} className="w-full px-3.5 py-2.5 rounded-xl bg-[#F6F4EC] border border-stone-200 text-sm" />
              <p className="text-[11px] text-[#17231C]/60 mt-1">{t('auth.passwordHint')}</p>
            </div>
            <button type="submit" disabled={submitting} className="w-full py-3 rounded-xl bg-[#14452B] text-white font-bold text-sm hover:bg-[#0F3822] disabled:opacity-60">
              {submitting ? t('auth.creating') : t('auth.createAccount')}
            </button>
          </form>
        )}

        <div className="text-center text-xs font-semibold text-[#14452B] pt-2 border-t border-stone-200">
          {t('auth.alreadyHave')} <Link to="/login" className="hover:underline">{t('auth.signInArrow')}</Link>
        </div>
      </div>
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
      await apiFetch('/auth/verify-email', { method: 'POST', body: JSON.stringify({ token }) });
      setStatus('done');
      setMessage('Email verified successfully.');
    } catch (err) {
      setStatus('error');
      setMessage(err instanceof Error ? err.message : 'Verification failed.');
    }
  };

  return (
    <div className="max-w-md mx-auto px-4 py-14">
      <div className="bg-white rounded-2xl border border-stone-200/90 shadow-sm p-7 space-y-4 text-center">
        <h1 className="text-xl font-bold text-[#17231C]">Email Verification</h1>
        {status === 'idle' && (
          <button type="button" onClick={verify} className="px-5 py-2.5 rounded-xl bg-[#14452B] text-white text-sm font-bold">
            Confirm Email Verification
          </button>
        )}
        {message && <p className="text-sm">{message}</p>}
        {status === 'done' && (
          <Link to="/login" className="inline-block text-sm font-bold text-[#14452B] underline">
            Go to Sign In →
          </Link>
        )}
      </div>
    </div>
  );
}

export function ForgotPasswordPage() {
  const { t } = useTranslation();
  const [email, setEmail] = useState('');
  const [done, setDone] = useState(false);
  const [err, setErr] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr('');
    setSubmitting(true);
    try {
      await supabaseRecoverPassword(email);
      setDone(true);
    } catch {
      setErr('Password recovery service is temporarily unavailable. Please try again shortly.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="max-w-md mx-auto px-4 py-14">
      <form onSubmit={submit} className="bg-white rounded-2xl border border-stone-200/90 shadow-sm p-7 space-y-4">
        <h1 className="text-xl font-bold text-[#17231C]">{t('auth.forgotTitle')}</h1>
        {err && <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-800 text-xs">{err}</div>}
        {done ? (
          <p className="text-sm text-emerald-800">{t('auth.resetSent')}</p>
        ) : (
          <>
            <input type="email" required aria-label={t('auth.email')} placeholder={t('auth.email')} value={email} onChange={(e) => setEmail(e.target.value)} className="w-full px-3.5 py-2.5 rounded-xl bg-[#F6F4EC] border border-stone-200 text-sm" />
            <button type="submit" disabled={submitting} className="w-full py-2.5 rounded-xl bg-[#14452B] text-white font-bold text-sm disabled:opacity-60">
              {submitting ? 'Sending...' : t('auth.sendReset')}
            </button>
          </>
        )}
      </form>
    </div>
  );
}
