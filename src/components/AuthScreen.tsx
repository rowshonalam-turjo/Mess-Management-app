import { useState, type FormEvent } from 'react';
import {
  createUserWithEmailAndPassword,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  updateProfile,
} from 'firebase/auth';
import { ArrowLeft, Eye, EyeOff, KeyRound, UtensilsCrossed } from 'lucide-react';
import { auth, captureWorkspaceCredential, googleAuthProvider } from '../lib/firebase';
import {
  getFirebaseOperationNotAllowedMessage,
  type AuthOperationContext,
} from '../utils/authToken';
import { normalizePhoneNumber } from '../utils/messCalculations';

type AuthMode = 'signin' | 'signup' | 'forgot';

interface AuthScreenProps {
  initialNotice?: string | null;
  onClearNotice?: () => void;
  onPendingProfile?: (profile: { name: string; phone: string }) => void;
}

function mapFirebaseAuthError(err: unknown, context: AuthOperationContext = 'email_signin'): string {
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: string }).code)
      : '';

  switch (code) {
    case 'auth/popup-closed-by-user':
      return 'Google sign-in was canceled.';
    case 'auth/popup-blocked':
      return 'Popup blocked. Please allow popups and try again.';
    case 'auth/operation-not-allowed':
      return getFirebaseOperationNotAllowedMessage(context);
    case 'auth/argument-error':
      return 'Authentication request could not be completed. Please refresh and try again.';
    case 'auth/invalid-email':
      return 'Enter a valid email address.';
    case 'auth/user-not-found':
    case 'auth/wrong-password':
    case 'auth/invalid-credential':
      return 'Incorrect email or password.';
    case 'auth/email-already-in-use':
      return 'Email already registered. Please sign in.';
    case 'auth/weak-password':
      return 'Password must be at least 6 characters.';
    case 'auth/too-many-requests':
      return 'Too many attempts. Try again shortly.';
    default:
      if (err instanceof Error && err.message && !err.message.includes('Firebase:')) {
        return err.message;
      }
      return 'Authentication failed. Please try again.';
  }
}

export function AuthScreen({
  initialNotice,
  onClearNotice,
  onPendingProfile,
}: AuthScreenProps) {
  const [mode, setMode] = useState<AuthMode>('signin');

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [signupPhone, setSignupPhone] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  const resetMessages = () => {
    setError(null);
    setSuccessMessage(null);
    onClearNotice?.();
  };

  const handleEmailAuth = async (e: FormEvent) => {
    e.preventDefault();
    resetMessages();

    const trimmedEmail = email.trim();
    if (mode === 'signup' && name.trim().length < 2) {
      setError('Please enter your full name (at least 2 characters).');
      return;
    }
    if (!trimmedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      setError('Enter a valid email address.');
      return;
    }

    let normalizedPhone = '';
    if (mode === 'signup' && signupPhone.trim().length > 0) {
      const parsed = normalizePhoneNumber(signupPhone);
      if (!parsed) {
        setError('Enter phone with country code (e.g. +8801712345678).');
        return;
      }
      normalizedPhone = parsed;
    }

    if (password.length < 6) {
      setError('Password must be at least 6 characters.');
      return;
    }

    setSubmitting(true);
    try {
      if (mode === 'signup') {
        const trimmedName = name.trim();
        onPendingProfile?.({ name: trimmedName, phone: normalizedPhone });
        const cred = await createUserWithEmailAndPassword(auth, trimmedEmail, password);
        await updateProfile(cred.user, { displayName: trimmedName });
        await cred.user.getIdToken(true);
      } else {
        await signInWithEmailAndPassword(auth, trimmedEmail, password);
      }
    } catch (err) {
      onPendingProfile?.({ name: '', phone: '' });
      setError(mapFirebaseAuthError(err, mode === 'signup' ? 'email_signup' : 'email_signin'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleSendResetEmail = async (e: FormEvent) => {
    e.preventDefault();
    resetMessages();

    const trimmedEmail = email.trim().toLowerCase();
    if (!trimmedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      setError('Enter your registered email address.');
      return;
    }

    setSubmitting(true);
    try {
      await sendPasswordResetEmail(auth, trimmedEmail);
      setEmail(trimmedEmail);
      setSuccessMessage('Password reset link sent! Check your inbox and spam folder.');
    } catch (err) {
      setError(mapFirebaseAuthError(err, 'password_reset'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleGoogleSignIn = async () => {
    setSubmitting(true);
    resetMessages();
    try {
      const result = await signInWithPopup(auth, googleAuthProvider);
      captureWorkspaceCredential(result);
    } catch (err) {
      setError(mapFirebaseAuthError(err, 'google'));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="obsidian-canvas min-h-screen text-[#dfe2ef] flex items-center justify-center p-4">
      <div className="w-full max-w-[420px] glass-level-2 rounded-3xl p-6 sm:p-7 space-y-5">
        <div className="space-y-2 text-center">
          <div className="w-12 h-12 rounded-2xl bg-emerald-500/15 border border-emerald-400/30 flex items-center justify-center mx-auto text-[#34D399]">
            {mode === 'forgot' ? (
              <KeyRound className="w-6 h-6" aria-hidden="true" />
            ) : (
              <UtensilsCrossed className="w-6 h-6" aria-hidden="true" />
            )}
          </div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-white">
            {mode === 'forgot' ? 'Reset Password' : 'MessLedger'}
          </h1>
        </div>

        {initialNotice && !error && !successMessage && (
          <p
            role="status"
            className="text-xs font-medium text-[#FBBF24] bg-amber-500/10 border border-amber-400/25 rounded-xl px-3.5 py-2.5 text-center"
          >
            {initialNotice}
          </p>
        )}

        {mode !== 'forgot' ? (
          <>
            <div
              role="tablist"
              aria-label="Authentication mode"
              className="grid grid-cols-2 gap-1 p-1 rounded-full bg-[#0D131F]/80 border border-white/[0.06]"
            >
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'signin'}
                onClick={() => {
                  setMode('signin');
                  resetMessages();
                }}
                className={`min-h-[38px] rounded-full text-xs font-semibold transition-colors cursor-pointer ${
                  mode === 'signin'
                    ? 'bg-white/[0.12] border border-white/[0.18] text-[#34D399]'
                    : 'text-slate-400 hover:text-slate-200 border border-transparent'
                }`}
              >
                Sign In
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'signup'}
                onClick={() => {
                  setMode('signup');
                  resetMessages();
                }}
                className={`min-h-[38px] rounded-full text-xs font-semibold transition-colors cursor-pointer ${
                  mode === 'signup'
                    ? 'bg-white/[0.12] border border-white/[0.18] text-[#34D399]'
                    : 'text-slate-400 hover:text-slate-200 border border-transparent'
                }`}
              >
                Sign Up
              </button>
            </div>

            <form onSubmit={(e) => void handleEmailAuth(e)} className="space-y-3" noValidate>
              {mode === 'signup' && (
                <div>
                  <label htmlFor="auth-name" className="block text-xs font-medium text-slate-300 mb-1.5">
                    Full Name
                  </label>
                  <input
                    id="auth-name"
                    type="text"
                    autoComplete="name"
                    enterKeyHint="next"
                    placeholder="e.g. Rafi Ahmed"
                    value={name}
                    onChange={(e) => {
                      setName(e.target.value);
                      resetMessages();
                    }}
                    className="w-full min-h-[44px] rounded-xl px-3.5 py-2 text-base sm:text-sm bg-[#0D131F]/80 border border-white/[0.1] text-white placeholder:text-slate-500 focus:outline-none focus:border-emerald-400"
                  />
                </div>
              )}

              <div>
                <label htmlFor="auth-email" className="block text-xs font-medium text-slate-300 mb-1.5">
                  Email
                </label>
                <input
                  id="auth-email"
                  type="email"
                  inputMode="email"
                  autoComplete="email"
                  enterKeyHint="next"
                  placeholder="you@example.com"
                  value={email}
                  onChange={(e) => {
                    setEmail(e.target.value);
                    resetMessages();
                  }}
                  className="w-full min-h-[44px] rounded-xl px-3.5 py-2 text-base sm:text-sm bg-[#0D131F]/80 border border-white/[0.1] text-white placeholder:text-slate-500 focus:outline-none focus:border-emerald-400"
                />
              </div>

              {mode === 'signup' && (
                <div>
                  <label htmlFor="auth-signup-phone" className="block text-xs font-medium text-slate-300 mb-1.5">
                    Phone Number (Optional)
                  </label>
                  <input
                    id="auth-signup-phone"
                    type="tel"
                    inputMode="tel"
                    autoComplete="tel"
                    enterKeyHint="next"
                    placeholder="+8801712345678"
                    value={signupPhone}
                    onChange={(e) => {
                      setSignupPhone(e.target.value);
                      resetMessages();
                    }}
                    className="w-full min-h-[44px] rounded-xl px-3.5 py-2 text-base sm:text-sm bg-[#0D131F]/80 border border-white/[0.1] text-white placeholder:text-slate-500 focus:outline-none focus:border-emerald-400"
                  />
                </div>
              )}

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label htmlFor="auth-password" className="block text-xs font-medium text-slate-300">
                    Password
                  </label>
                  {mode === 'signin' && (
                    <button
                      type="button"
                      onClick={() => {
                        setMode('forgot');
                        resetMessages();
                      }}
                      className="text-xs font-medium text-[#34D399] hover:text-emerald-300 cursor-pointer"
                    >
                      Forgot password?
                    </button>
                  )}
                </div>
                <div className="relative">
                  <input
                    id="auth-password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
                    enterKeyHint="go"
                    placeholder="At least 6 characters"
                    value={password}
                    onChange={(e) => {
                      setPassword(e.target.value);
                      resetMessages();
                    }}
                    className="w-full min-h-[44px] rounded-xl pl-3.5 pr-11 py-2 text-base sm:text-sm bg-[#0D131F]/80 border border-white/[0.1] text-white placeholder:text-slate-500 focus:outline-none focus:border-emerald-400"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 w-8 h-8 rounded-lg flex items-center justify-center text-slate-400 hover:text-white cursor-pointer"
                  >
                    {showPassword ? (
                      <EyeOff className="w-4 h-4" aria-hidden="true" />
                    ) : (
                      <Eye className="w-4 h-4" aria-hidden="true" />
                    )}
                  </button>
                </div>
              </div>

              {error && (
                <p
                  role="alert"
                  className="text-xs font-medium text-[#FB7185] bg-rose-500/10 border border-rose-500/25 rounded-xl px-3.5 py-2.5 text-center"
                >
                  {error}
                </p>
              )}

              {successMessage && (
                <p
                  role="status"
                  className="text-xs font-medium text-[#34D399] bg-emerald-500/10 border border-emerald-500/25 rounded-xl px-3.5 py-2.5 text-center"
                >
                  {successMessage}
                </p>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="w-full min-h-[44px] px-5 py-2.5 rounded-full text-sm font-semibold bg-white/[0.12] border border-white/[0.18] text-white hover:bg-white/[0.18] transition-colors cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
              >
                {submitting
                  ? mode === 'signup'
                    ? 'Creating account...'
                    : 'Signing in...'
                  : mode === 'signup'
                    ? 'Create Account'
                    : 'Sign In with Email'}
              </button>
            </form>

            <div className="flex items-center gap-3">
              <div className="h-px flex-1 bg-white/[0.08]" />
              <span className="text-[11px] font-semibold uppercase tracking-[0.06em] text-slate-500">
                or
              </span>
              <div className="h-px flex-1 bg-white/[0.08]" />
            </div>

            <button
              type="button"
              onClick={() => void handleGoogleSignIn()}
              disabled={submitting}
              className="w-full min-h-[48px] px-5 py-3 rounded-full text-sm font-semibold btn-primary-emerald inline-flex items-center justify-center gap-3 cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
            >
              <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                <path
                  fill="currentColor"
                  d="M21.35 11.1h-9.17v2.73h6.51c-.33 3.81-3.5 5.44-6.5 5.44C8.36 19.27 5 16.25 5 12c0-4.1 3.2-7.27 7.2-7.27c3.09 0 4.9 1.97 4.9 1.97L19 4.72S16.56 2 12.1 2C6.42 2 2.03 6.8 2.03 12c0 5.05 4.13 10 10.22 10c5.35 0 9.25-3.67 9.25-9.09c0-1.15-.15-1.81-.15-1.81Z"
                />
              </svg>
              {submitting ? 'Please wait...' : 'Continue with Google'}
            </button>
          </>
        ) : (
          <div className="space-y-4">
            <form onSubmit={(e) => void handleSendResetEmail(e)} className="space-y-3" noValidate>
              <div>
                <label htmlFor="reset-email" className="block text-xs font-medium text-slate-300 mb-1.5">
                  Registered Email
                </label>
                <input
                  id="reset-email"
                  type="email"
                  inputMode="email"
                  autoComplete="email"
                  enterKeyHint="done"
                  placeholder="you@example.com"
                  value={email}
                  onChange={(e) => {
                    setEmail(e.target.value);
                    resetMessages();
                  }}
                  className="w-full min-h-[44px] rounded-xl px-3.5 py-2 text-base sm:text-sm bg-[#0D131F]/80 border border-white/[0.1] text-white placeholder:text-slate-500 focus:outline-none focus:border-emerald-400"
                />
                <p className="text-[11px] text-slate-400 mt-1.5">
                  We will send a password reset link to your email address.
                </p>
              </div>

              {error && (
                <p
                  role="alert"
                  className="text-xs font-medium text-[#FB7185] bg-rose-500/10 border border-rose-500/25 rounded-xl px-3.5 py-2.5 text-center"
                >
                  {error}
                </p>
              )}

              {successMessage && (
                <p
                  role="status"
                  className="text-xs font-medium text-[#34D399] bg-emerald-500/10 border border-emerald-500/25 rounded-xl px-3.5 py-2.5 text-center"
                >
                  {successMessage}
                </p>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="w-full min-h-[44px] px-5 py-2.5 rounded-full text-sm font-semibold btn-primary-emerald cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
              >
                {submitting ? 'Sending reset link...' : 'Send Reset Link'}
              </button>
            </form>

            <button
              type="button"
              onClick={() => {
                setMode('signin');
                resetMessages();
              }}
              className="w-full min-h-[40px] rounded-full text-xs font-semibold text-slate-300 hover:text-white bg-white/[0.05] border border-white/[0.08] inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
            >
              <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
              Back to Sign In
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
