import { copy } from '../../i18n/copy';
import React, { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Lock, Mail, ShieldCheck, Sprout } from 'lucide-react';
import { apiFetch } from '../../lib/api';
import { supabaseRecoverPassword, supabaseSignIn, supabaseSignUp } from '../../lib/supabase';
import { useAuth } from '../../context/AuthContext';

interface OtpChallengeState {
  challengeId: string;
  challengeToken: string;
  maskedEmail: string;
  expiresInSeconds: number;
  resendCooldownSeconds: number;
}

function OtpVerifyCard({
  title,
  challenge,
  code,
  onCodeChange,
  onSubmit,
  onResend,
  onBack,
  submitting,
  resending,
  error,
  info,
  expiresLeft,
  resendLeft,
}: {
  title: string;
  challenge: OtpChallengeState;
  code: string;
  onCodeChange: (next: string) => void;
  onSubmit: (e: React.FormEvent) => void;
  onResend: () => void;
  onBack: () => void;
  submitting: boolean;
  resending: boolean;
  error: string;
  info: string;
  expiresLeft: number;
  resendLeft: number;
}) {
  const mins = Math.floor(expiresLeft / 60);
  const secs = expiresLeft % 60;
  return (
    <form onSubmit={onSubmit} className="space-y-4">
      <div className="p-3.5 rounded-xl bg-[#F6F4EC] border border-stone-200 text-xs space-y-1">
        <p className="font-bold text-[#14452B] flex items-center gap-1.5">
          <Mail className="w-4 h-4" />
          <span>{title}</span>
        </p>
        <p className="text-[#17231C]/80">
          {copy('Code sent to', 'कोड भेजा गया')} <strong>{challenge.maskedEmail}</strong>.{' '}
          {expiresLeft > 0 ? (
            <span>
              {copy('Expires in', 'शेष समय')}{' '}
              <strong>
                {mins}:{String(secs).padStart(2, '0')}
              </strong>
              .
            </span>
          ) : (
            <span className="text-red-700 font-bold">
              {copy('Code expired — request a new code below.', 'कोड की अवधि समाप्त। नया कोड माँगें।')}
            </span>
          )}
        </p>
      </div>

      {info && (
        <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs font-medium">
          {info}
        </div>
      )}
      {error && (
        <div
          role="alert"
          className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-800 text-xs font-medium"
        >
          {error}
        </div>
      )}

      <div>
        <label
          htmlFor="authpages-1"
          className="block text-xs font-bold uppercase tracking-wider text-[#17231C]/70 mb-1.5"
        >
          {copy('6-Digit Verification Code', '6 अंकों का सत्यापन कोड')}
        </label>
        <input
          id="authpages-1"
          type="text"
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="[0-9]{6}"
          maxLength={6}
          required
          placeholder="000000"
          value={code}
          onChange={(e) => onCodeChange(e.target.value.replace(/\D/g, '').slice(0, 6))}
          className="w-full px-4 py-3 rounded-xl bg-[#F6F4EC] border border-stone-200 text-center text-2xl font-mono font-extrabold tracking-[0.4em] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#14452B]"
        />
      </div>

      <button
        type="submit"
        disabled={submitting || code.length !== 6 || expiresLeft <= 0}
        className="w-full py-3 rounded-xl bg-[#14452B] text-white font-bold text-sm hover:bg-[#0F3822] disabled:opacity-50 transition-colors"
      >
        {submitting ? 'Verifying...' : 'Verify & Continue'}
      </button>

      <div className="flex items-center justify-between text-xs pt-1">
        <button type="button" onClick={onBack} className="text-[#17231C]/70 hover:underline font-semibold">
          {copy('← Back', '← पीछे')}
        </button>
        <button
          type="button"
          disabled={resending || resendLeft > 0}
          onClick={onResend}
          className="text-[#14452B] font-bold hover:underline disabled:opacity-50 disabled:no-underline"
        >
          {resending ? 'Sending...' : resendLeft > 0 ? `Resend code in ${resendLeft}s` : 'Resend new code'}
        </button>
      </div>
    </form>
  );
}

export function LoginPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { t } = useTranslation();
  const { refreshSession } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [otpEnabled, setOtpEnabled] = useState(false);
  const [challenge, setChallenge] = useState<OtpChallengeState | null>(null);
  const [otpCode, setOtpCode] = useState('');
  const [expiresLeft, setExpiresLeft] = useState(0);
  const [resendLeft, setResendLeft] = useState(0);
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [resending, setResending] = useState(false);

  useEffect(() => {
    apiFetch<{ enabled: boolean }>('/auth/otp/config')
      .then((res) => setOtpEnabled(Boolean(res.enabled)))
      .catch(() => setOtpEnabled(false));
  }, []);

  useEffect(() => {
    if (!challenge) return;
    const timer = window.setInterval(() => {
      setExpiresLeft((s) => Math.max(0, s - 1));
      setResendLeft((s) => Math.max(0, s - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [challenge]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setInfo('');
    setSubmitting(true);
    try {
      if (!otpEnabled) {
        await supabaseSignIn(email, password);
        await refreshSession();
        const sessionData = await apiFetch<{ user: { isStaff: boolean } | null }>('/auth/session');
        const target = searchParams.get('redirect') || '';
        const redirect = /^\/(account|booking)(\/|\?|$)/.test(target) ? target : '/account';
        navigate(sessionData.user?.isStaff ? '/admin' : redirect || '/account');
        return;
      }

      const res = await apiFetch<{
        flow: 'STAFF_DIRECT' | 'CUSTOMER_OTP';
        user?: { isStaff: boolean };
        challengeId?: string;
        challengeToken?: string;
        maskedEmail?: string;
        expiresInSeconds?: number;
        resendCooldownSeconds?: number;
      }>('/auth/otp/login/start', {
        method: 'POST',
        body: JSON.stringify({ email, password }),
      });

      if (res.flow === 'STAFF_DIRECT') {
        await refreshSession();
        navigate('/admin');
        return;
      }

      if (res.challengeId && res.challengeToken) {
        setChallenge({
          challengeId: res.challengeId,
          challengeToken: res.challengeToken,
          maskedEmail: res.maskedEmail ?? '***',
          expiresInSeconds: res.expiresInSeconds ?? 300,
          resendCooldownSeconds: res.resendCooldownSeconds ?? 60,
        });
        setExpiresLeft(res.expiresInSeconds ?? 300);
        setResendLeft(res.resendCooldownSeconds ?? 60);
        setOtpCode('');
        setInfo('Enter the 6-digit verification code sent to your email.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Login failed');
    } finally {
      setSubmitting(false);
    }
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!challenge) return;
    setError('');
    setSubmitting(true);
    try {
      await apiFetch('/auth/otp/login/verify', {
        method: 'POST',
        body: JSON.stringify({
          challengeId: challenge.challengeId,
          challengeToken: challenge.challengeToken,
          code: otpCode,
        }),
      });
      await refreshSession();
      const target = searchParams.get('redirect') || '';
      const redirect = /^\/(account|booking)(\/|\?|$)/.test(target) ? target : '/account';
      navigate(redirect || '/account');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Verification failed');
    } finally {
      setSubmitting(false);
    }
  };

  const handleResendOtp = async () => {
    if (!challenge) return;
    setError('');
    setInfo('');
    setResending(true);
    try {
      const res = await apiFetch<OtpChallengeState & { message?: string }>('/auth/otp/login/resend', {
        method: 'POST',
        body: JSON.stringify({
          challengeId: challenge.challengeId,
          challengeToken: challenge.challengeToken,
        }),
      });
      setChallenge({
        challengeId: res.challengeId,
        challengeToken: res.challengeToken,
        maskedEmail: res.maskedEmail,
        expiresInSeconds: res.expiresInSeconds,
        resendCooldownSeconds: res.resendCooldownSeconds,
      });
      setExpiresLeft(res.expiresInSeconds ?? 300);
      setResendLeft(res.resendCooldownSeconds ?? 60);
      setOtpCode('');
      setInfo(res.message ?? 'A new 6-digit code has been sent. Please use the newest code.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not resend code');
    } finally {
      setResending(false);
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

        {challenge ? (
          <OtpVerifyCard
            title="Verify Sign-In Code"
            challenge={challenge}
            code={otpCode}
            onCodeChange={setOtpCode}
            onSubmit={handleVerifyOtp}
            onResend={handleResendOtp}
            onBack={() => {
              setChallenge(null);
              setError('');
              setInfo('');
            }}
            submitting={submitting}
            resending={resending}
            error={error}
            info={info}
            expiresLeft={expiresLeft}
            resendLeft={resendLeft}
          />
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            {error && (
              <div
                role="alert"
                className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-800 text-xs font-medium"
              >
                {error}
              </div>
            )}
            <div>
              <label
                htmlFor="authpages-2"
                className="block text-xs font-bold uppercase tracking-wider text-[#17231C]/70 mb-1.5"
              >
                {t('auth.email')}
              </label>
              <input
                id="authpages-2"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl bg-[#F6F4EC] border border-stone-200 text-sm focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#14452B]"
              />
            </div>
            <div>
              <label
                htmlFor="authpages-3"
                className="block text-xs font-bold uppercase tracking-wider text-[#17231C]/70 mb-1.5"
              >
                {t('auth.password')}
              </label>
              <input
                id="authpages-3"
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
        )}

        <div className="flex justify-between text-xs font-semibold text-[#14452B] pt-2 border-t border-stone-200">
          <Link to="/forgot-password" className="hover:underline">
            {t('auth.forgot')}
          </Link>
          <Link to={'/register?' + searchParams.toString()} className="hover:underline">
            {t('auth.createLink')}
          </Link>
        </div>
      </div>
    </div>
  );
}

export function RegisterPage() {
  const [query] = useSearchParams();
  const target = query.get('redirect') || '';
  const afterRegister = /^\/(account|booking)(\/|\?|$)/.test(target) ? target : '/account';
  const loginLink = '/login?redirect=' + encodeURIComponent(afterRegister);
  const navigate = useNavigate();
  const { t, i18n } = useTranslation();
  const { refreshSession } = useAuth();
  const [form, setForm] = useState({ fullName: '', email: '', mobile: '', password: '' });
  const [otpEnabled, setOtpEnabled] = useState(false);
  const [challenge, setChallenge] = useState<OtpChallengeState | null>(null);
  const [otpCode, setOtpCode] = useState('');
  const [expiresLeft, setExpiresLeft] = useState(0);
  const [resendLeft, setResendLeft] = useState(0);
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [resending, setResending] = useState(false);
  const [confirmMessage, setConfirmMessage] = useState<string | null>(null);

  useEffect(() => {
    apiFetch<{ enabled: boolean }>('/auth/otp/config')
      .then((res) => setOtpEnabled(Boolean(res.enabled)))
      .catch(() => setOtpEnabled(false));
  }, []);

  useEffect(() => {
    if (!challenge) return;
    const timer = window.setInterval(() => {
      setExpiresLeft((s) => Math.max(0, s - 1));
      setResendLeft((s) => Math.max(0, s - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [challenge]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setInfo('');
    setSubmitting(true);
    try {
      if (!otpEnabled) {
        const res = await supabaseSignUp(form);
        if (res.hasSession) {
          await refreshSession();
          navigate(afterRegister);
        } else {
          setConfirmMessage(`Account created for ${res.email}! Check your email to confirm, then sign in.`);
        }
        return;
      }

      const res = await apiFetch<OtpChallengeState & { message?: string }>('/auth/otp/register/start', {
        method: 'POST',
        body: JSON.stringify({
          ...form,
          preferredLang: i18n.language === 'hi' ? 'hi' : 'en',
        }),
      });
      setChallenge({
        challengeId: res.challengeId,
        challengeToken: res.challengeToken,
        maskedEmail: res.maskedEmail,
        expiresInSeconds: res.expiresInSeconds,
        resendCooldownSeconds: res.resendCooldownSeconds,
      });
      setExpiresLeft(res.expiresInSeconds ?? 300);
      setResendLeft(res.resendCooldownSeconds ?? 60);
      setOtpCode('');
      setInfo(res.message ?? 'Enter the 6-digit verification code sent to your email.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Registration failed');
    } finally {
      setSubmitting(false);
    }
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!challenge) return;
    setError('');
    setSubmitting(true);
    try {
      await apiFetch('/auth/otp/register/verify', {
        method: 'POST',
        body: JSON.stringify({
          challengeId: challenge.challengeId,
          challengeToken: challenge.challengeToken,
          code: otpCode,
        }),
      });
      await refreshSession();
      navigate(afterRegister);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Verification failed');
    } finally {
      setSubmitting(false);
    }
  };

  const handleResendOtp = async () => {
    if (!challenge) return;
    setError('');
    setInfo('');
    setResending(true);
    try {
      const res = await apiFetch<OtpChallengeState & { message?: string }>('/auth/otp/register/resend', {
        method: 'POST',
        body: JSON.stringify({
          challengeId: challenge.challengeId,
          challengeToken: challenge.challengeToken,
        }),
      });
      setChallenge({
        challengeId: res.challengeId,
        challengeToken: res.challengeToken,
        maskedEmail: res.maskedEmail,
        expiresInSeconds: res.expiresInSeconds,
        resendCooldownSeconds: res.resendCooldownSeconds,
      });
      setExpiresLeft(res.expiresInSeconds ?? 300);
      setResendLeft(res.resendCooldownSeconds ?? 60);
      setOtpCode('');
      setInfo(res.message ?? 'A new 6-digit code has been sent. Please use the newest code.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not resend code');
    } finally {
      setResending(false);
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
          <div
            role="alert"
            className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-800 text-xs font-medium"
          >
            {error}
          </div>
        )}

        {confirmMessage ? (
          <div className="p-5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-sm space-y-3 text-center">
            <ShieldCheck className="w-7 h-7 mx-auto text-emerald-700" />
            <p className="text-xs">{confirmMessage}</p>
            <Link
              to={loginLink}
              className="inline-block px-4 py-2 rounded-xl bg-[#14452B] text-white text-xs font-bold"
            >
              {t('auth.signInArrow')}
            </Link>
          </div>
        ) : challenge ? (
          <OtpVerifyCard
            title="Verify Email to Complete Registration"
            challenge={challenge}
            code={otpCode}
            onCodeChange={setOtpCode}
            onSubmit={handleVerifyOtp}
            onResend={handleResendOtp}
            onBack={() => {
              setChallenge(null);
              setError('');
              setInfo('');
            }}
            submitting={submitting}
            resending={resending}
            error={error}
            info={info}
            expiresLeft={expiresLeft}
            resendLeft={resendLeft}
          />
        ) : (
          <form onSubmit={handleSubmit} className="space-y-3.5">
            <div>
              <label
                htmlFor="authpages-4"
                className="block text-xs font-bold uppercase tracking-wider text-[#17231C]/70 mb-1"
              >
                {t('auth.fullName')}
              </label>
              <input
                id="authpages-4"
                type="text"
                required
                value={form.fullName}
                onChange={(e) => setForm({ ...form, fullName: e.target.value })}
                className="w-full px-3.5 py-2.5 rounded-xl bg-[#F6F4EC] border border-stone-200 text-sm"
              />
            </div>
            <div>
              <label
                htmlFor="authpages-5"
                className="block text-xs font-bold uppercase tracking-wider text-[#17231C]/70 mb-1"
              >
                {t('auth.email')}
              </label>
              <input
                id="authpages-5"
                type="email"
                required
                value={form.email}
                onChange={(e) => setForm({ ...form, email: e.target.value })}
                className="w-full px-3.5 py-2.5 rounded-xl bg-[#F6F4EC] border border-stone-200 text-sm"
              />
            </div>
            <div>
              <label
                htmlFor="authpages-6"
                className="block text-xs font-bold uppercase tracking-wider text-[#17231C]/70 mb-1"
              >
                {t('auth.mobile')}
              </label>
              <input
                id="authpages-6"
                type="tel"
                required
                value={form.mobile}
                onChange={(e) => setForm({ ...form, mobile: e.target.value })}
                className="w-full px-3.5 py-2.5 rounded-xl bg-[#F6F4EC] border border-stone-200 text-sm"
              />
            </div>
            <div>
              <label
                htmlFor="authpages-7"
                className="block text-xs font-bold uppercase tracking-wider text-[#17231C]/70 mb-1"
              >
                {t('auth.password')}
              </label>
              <input
                id="authpages-7"
                type="password"
                required
                minLength={8}
                value={form.password}
                onChange={(e) => setForm({ ...form, password: e.target.value })}
                className="w-full px-3.5 py-2.5 rounded-xl bg-[#F6F4EC] border border-stone-200 text-sm"
              />
              <p className="text-[11px] text-[#17231C]/60 mt-1">{t('auth.passwordHint')}</p>
            </div>
            <button
              type="submit"
              disabled={submitting}
              className="w-full py-3 rounded-xl bg-[#14452B] text-white font-bold text-sm hover:bg-[#0F3822] disabled:opacity-60"
            >
              {submitting ? t('auth.creating') : t('auth.createAccount')}
            </button>
          </form>
        )}

        <div className="text-center text-xs font-semibold text-[#14452B] pt-2 border-t border-stone-200">
          {t('auth.alreadyHave')}{' '}
          <Link to={loginLink} className="hover:underline">
            {t('auth.signInArrow')}
          </Link>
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
        <h1 className="text-xl font-bold text-[#17231C]">{copy('Email Verification', 'ईमेल सत्यापन')}</h1>
        {status === 'idle' && (
          <button
            type="button"
            onClick={verify}
            className="px-5 py-2.5 rounded-xl bg-[#14452B] text-white text-sm font-bold"
          >
            {copy('Confirm Email Verification', 'ईमेल सत्यापित करें')}
          </button>
        )}
        {message && <p className="text-sm">{message}</p>}
        {status === 'done' && (
          <Link to="/login" className="inline-block text-sm font-bold text-[#14452B] underline">
            {copy('Go to Sign In →', 'साइन इन करें →')}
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
        {err && (
          <div role="alert" className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-800 text-xs">
            {err}
          </div>
        )}
        {done ? (
          <p className="text-sm text-emerald-800">{t('auth.resetSent')}</p>
        ) : (
          <>
            <input
              type="email"
              required
              aria-label={t('auth.email')}
              placeholder={t('auth.email')}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-xl bg-[#F6F4EC] border border-stone-200 text-sm"
            />
            <button
              type="submit"
              disabled={submitting}
              className="w-full py-2.5 rounded-xl bg-[#14452B] text-white font-bold text-sm disabled:opacity-60"
            >
              {submitting ? 'Sending...' : t('auth.sendReset')}
            </button>
          </>
        )}
      </form>
    </div>
  );
}
