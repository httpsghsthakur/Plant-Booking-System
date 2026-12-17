import { copy } from '../../i18n/copy';
import React, { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Lock, Mail, ShieldCheck, Sprout } from 'lucide-react';
import { apiFetch } from '../../lib/api';
import { supabaseRecoverPassword, supabaseSignIn, supabaseSignUp } from '../../lib/supabase';
import { useAuth } from '../../context/AuthContext';

interface OtpChallengeState {
  receivedAt: number;
  challengeId: string;
  challengeToken: string;
  maskedEmail: string;
  expiresInSeconds: number;
  resendCooldownSeconds: number;
}

async function confirmSession(refresh: ReturnType<typeof useAuth>['refreshSession']) {
  const user = await refresh();
  if (!user)
    throw new Error(
      copy(
        'Session unavailable. Allow cookies and sign in again.',
        'सत्र उपलब्ध नहीं है। कुकीज़ की अनुमति देकर फिर से लॉगिन करें।',
      ),
    );
  return user;
}

async function otpEnabled() {
  let result: { enabled: boolean } | null = null;
  try {
    result = await apiFetch<{ enabled: boolean }>('/auth/otp/config', { cache: 'no-store' });
  } catch (err) {
    const detail = err instanceof Error ? err.message : '';
    throw new Error(
      detail ||
        copy(
          'Cannot confirm sign-in settings. Check your connection and retry.',
          'लॉगिन सेटिंग की पुष्टि नहीं हुई। पुनः प्रयास करें।',
        ),
    );
  }
  if (typeof result?.enabled !== 'boolean') {
    throw new Error(
      copy(
        'Cannot confirm sign-in settings. Check your connection and retry.',
        'लॉगिन सेटिंग की पुष्टि नहीं हुई। पुनः प्रयास करें।',
      ),
    );
  }
  return result.enabled;
}

function useChallengeClock(challenge: OtpChallengeState | null) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!challenge) return;
    const tick = () => setNow(Date.now());
    tick();
    const timer = window.setInterval(tick, 1000);
    document.addEventListener('visibilitychange', tick);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [challenge]);
  const elapsed = challenge ? Math.max(0, Math.floor((now - challenge.receivedAt) / 1000)) : 0;
  return {
    expiresLeft: Math.max(0, (challenge?.expiresInSeconds ?? 0) - elapsed),
    resendLeft: Math.max(0, (challenge?.resendCooldownSeconds ?? 0) - elapsed),
  };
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
          {copy('Check your inbox at', 'अपना ईमेल देखें')} <strong>{challenge.maskedEmail}</strong>.{' '}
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
              {copy('Code expired. Go back and start again.', 'कोड की अवधि समाप्त। पीछे जाकर फिर से शुरू करें।')}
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
          autoFocus
          disabled={submitting || resending || expiresLeft <= 0}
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
        type="submit" aria-busy={submitting}
        disabled={submitting || resending || code.length !== 6 || expiresLeft <= 0}
        className="w-full py-3 rounded-xl bg-[#14452B] text-white font-bold text-sm hover:bg-[#0F3822] disabled:opacity-50 transition-colors"
      >
        {submitting ? copy('Verifying…', 'जाँच जारी है…') : copy('Verify & Continue', 'सत्यापित करें और आगे बढ़ें')}
      </button>

      <div className="flex items-center justify-between text-xs pt-1">
        <button
          type="button"
          disabled={submitting || resending}
          onClick={onBack}
          className="text-[#17231C]/70 hover:underline font-semibold"
        >
          {copy('← Back', '← पीछे')}
        </button>
        <button
          type="button"
          disabled={submitting || resending || expiresLeft <= 0 || resendLeft > 0}
          onClick={onResend}
          className="text-[#14452B] font-bold hover:underline disabled:opacity-50 disabled:no-underline"
        >
          {resending
            ? copy('Sending…', 'भेज रहे हैं…')
            : resendLeft > 0
              ? copy(`Resend in ${resendLeft}s`, `${resendLeft} सेकंड में दोबारा भेजें`)
              : copy('Resend code', 'कोड दोबारा भेजें')}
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
  const [challenge, setChallenge] = useState<OtpChallengeState | null>(null);
  const [otpCode, setOtpCode] = useState('');
  const { expiresLeft, resendLeft } = useChallengeClock(challenge);
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [resending, setResending] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setInfo('');
    setSubmitting(true);
    try {
      if (!(await otpEnabled())) {
        await supabaseSignIn(email, password);
        const sessionUser = await confirmSession(refreshSession);
        const target = searchParams.get('redirect') || '';
        const redirect = /^\/(account|booking)(\/|\?|$)/.test(target) ? target : '/account';
        navigate(sessionUser.isStaff ? '/admin' : redirect || '/account');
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
        await confirmSession(refreshSession);
        navigate('/admin');
        return;
      }

      if (res.challengeId && res.challengeToken) {
        setChallenge({
          receivedAt: Date.now(),
          challengeId: res.challengeId,
          challengeToken: res.challengeToken,
          maskedEmail: res.maskedEmail ?? '***',
          expiresInSeconds: res.expiresInSeconds ?? 300,
          resendCooldownSeconds: res.resendCooldownSeconds ?? 60,
        });
        setOtpCode('');
        setPassword('');
        setInfo(copy('Enter the 6-digit code from your email.', 'ईमेल से 6 अंकों का कोड दर्ज करें।'));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Login failed');
    } finally {
      setSubmitting(false);
    }
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!challenge || submitting || resending) return;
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
      await confirmSession(refreshSession);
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
    if (!challenge || submitting || resending) return;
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
        receivedAt: Date.now(),
        challengeId: res.challengeId,
        challengeToken: res.challengeToken,
        maskedEmail: res.maskedEmail,
        expiresInSeconds: res.expiresInSeconds,
        resendCooldownSeconds: res.resendCooldownSeconds,
      });
      setOtpCode('');
      setInfo(copy('Use only the newest code.', 'केवल नवीनतम कोड का उपयोग करें।'));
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
            title={copy('Verify sign-in code', 'लॉगिन कोड सत्यापित करें')}
            challenge={challenge}
            code={otpCode}
            onCodeChange={setOtpCode}
            onSubmit={handleVerifyOtp}
            onResend={handleResendOtp}
            onBack={() => {
              setChallenge(null);
              setOtpCode('');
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
              type="submit" aria-busy={submitting}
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
  const [challenge, setChallenge] = useState<OtpChallengeState | null>(null);
  const [otpCode, setOtpCode] = useState('');
  const { expiresLeft, resendLeft } = useChallengeClock(challenge);
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [resending, setResending] = useState(false);
  const [confirmMessage, setConfirmMessage] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setInfo('');
    setSubmitting(true);
    try {
      if (!(await otpEnabled())) {
        const res = await supabaseSignUp(form);
        if (res.hasSession) {
          await confirmSession(refreshSession);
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
        receivedAt: Date.now(),
        challengeId: res.challengeId,
        challengeToken: res.challengeToken,
        maskedEmail: res.maskedEmail,
        expiresInSeconds: res.expiresInSeconds,
        resendCooldownSeconds: res.resendCooldownSeconds,
      });
      setOtpCode('');
      setForm((prev) => ({ ...prev, password: '' }));
      setInfo(
        copy(
          'New customers receive a code by email. Already registered? Go back and sign in.',
          'नए ग्राहकों को ईमेल पर कोड मिलेगा। पहले से पंजीकृत हैं तो वापस जाकर लॉगिन करें।',
        ),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Registration failed');
    } finally {
      setSubmitting(false);
    }
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!challenge || submitting || resending) return;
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
      await confirmSession(refreshSession);
      navigate(afterRegister);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Verification failed');
    } finally {
      setSubmitting(false);
    }
  };

  const handleResendOtp = async () => {
    if (!challenge || submitting || resending) return;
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
        receivedAt: Date.now(),
        challengeId: res.challengeId,
        challengeToken: res.challengeToken,
        maskedEmail: res.maskedEmail,
        expiresInSeconds: res.expiresInSeconds,
        resendCooldownSeconds: res.resendCooldownSeconds,
      });
      setOtpCode('');
      setInfo(copy('Use only the newest code.', 'केवल नवीनतम कोड का उपयोग करें।'));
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
            title={copy('Verify your registration email', 'पंजीकरण के लिए ईमेल सत्यापित करें')}
            challenge={challenge}
            code={otpCode}
            onCodeChange={setOtpCode}
            onSubmit={handleVerifyOtp}
            onResend={handleResendOtp}
            onBack={() => {
              setChallenge(null);
              setOtpCode('');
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
              type="submit" aria-busy={submitting}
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
      <form
        onSubmit={submit}
        className="bg-white rounded-2xl border border-stone-200/90 shadow-sm p-7 space-y-4"
      >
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
              type="submit" aria-busy={submitting}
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
