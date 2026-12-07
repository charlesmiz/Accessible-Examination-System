import React, { useState } from 'react';
import { Lock, ShieldCheck, UserPlus } from 'lucide-react';
import { hashPassword, verifyPassword } from '../../crypto/cryptoUtils';
import { StudioUser } from '../../types/exam';

interface StudioLoginProps {
  users: StudioUser[];
  onCreateFirstAdmin: (adminUser: StudioUser) => Promise<void>;
  onLoginSuccess: (user: StudioUser) => void;
}

export const StudioLogin: React.FC<StudioLoginProps> = ({
  users,
  onCreateFirstAdmin,
  onLoginSuccess,
}) => {
  const isFirstLaunch = users.length === 0;

  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const handleFirstAdminSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    const cleanUser = username.trim().toLowerCase();
    const cleanName = displayName.trim();
    if (cleanUser.length < 3) {
      setError('Username must be at least 3 characters.');
      return;
    }
    if (!cleanName) {
      setError('Enter the full name for this Admin account.');
      return;
    }
    if (password.length < 8) {
      setError('Password must be at least 8 characters long.');
      return;
    }
    if (password !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }

    setBusy(true);
    try {
      const passwordHash = await hashPassword(password);
      const adminUser: StudioUser = {
        id: `usr-${Date.now()}`,
        username: cleanUser,
        displayName: cleanName,
        role: 'admin',
        passwordHash,
        createdAt: new Date().toISOString(),
      };
      await onCreateFirstAdmin(adminUser);
      onLoginSuccess(adminUser);
    } catch {
      setError('Could not initialize local account. Ensure Web Crypto is available in this browser.');
    } finally {
      setBusy(false);
    }
  };

  const handleSignInSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    const cleanUser = username.trim().toLowerCase();
    const target = users.find((u) => u.username.toLowerCase() === cleanUser);

    if (!target) {
      setError('Invalid username or password.');
      return;
    }

    setBusy(true);
    try {
      const ok = await verifyPassword(password, target.passwordHash);
      if (!ok) {
        setError('Invalid username or password.');
        return;
      }
      onLoginSuccess(target);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col justify-center px-6 py-12">
      <div className="mx-auto w-full max-w-lg space-y-6">
        <div className="space-y-2">
          <p className="text-sm font-semibold text-emerald-800">VoiceExam NG</p>
          <h1 className="text-3xl font-bold tracking-tight text-slate-950">
            {isFirstLaunch ? 'Exam Studio — First-Time Admin Setup' : 'Exam Studio Sign In'}
          </h1>
          <p className="text-sm text-slate-600 leading-relaxed">
            {isFirstLaunch
              ? 'Create the initial Admin account on this device to manage lecturers, exam officers, and exam preparation.'
              : 'Sign in with your local Lecturer, Exam Officer, or Admin account to prepare and approve audio examinations.'}
          </p>
        </div>

        <section className="rounded-xl border border-slate-200 bg-white p-6 space-y-5">
          <form
            onSubmit={(e) => void (isFirstLaunch ? handleFirstAdminSubmit(e) : handleSignInSubmit(e))}
            className="space-y-4"
          >
            <div>
              <label htmlFor="studio-username" className="block text-sm font-semibold text-slate-800">
                Username
              </label>
              <input
                id="studio-username"
                type="text"
                autoComplete="username"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder={isFirstLaunch ? 'e.g. admin or dr.okafor' : 'Enter username'}
                className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-base text-slate-950"
              />
            </div>

            {isFirstLaunch && (
              <div>
                <label htmlFor="studio-display-name" className="block text-sm font-semibold text-slate-800">
                  Full Name
                </label>
                <input
                  id="studio-display-name"
                  type="text"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="e.g. Prof. Adaobi Nwosu"
                  className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-base text-slate-950"
                />
              </div>
            )}

            <div>
              <label htmlFor="studio-password" className="block text-sm font-semibold text-slate-800">
                Password {isFirstLaunch ? '(min 8 characters)' : ''}
              </label>
              <input
                id="studio-password"
                type="password"
                autoComplete={isFirstLaunch ? 'new-password' : 'current-password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter password"
                className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-base text-slate-950"
              />
            </div>

            {isFirstLaunch && (
              <div>
                <label
                  htmlFor="studio-confirm-password"
                  className="block text-sm font-semibold text-slate-800"
                >
                  Confirm Password
                </label>
                <input
                  id="studio-confirm-password"
                  type="password"
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Re-enter password"
                  className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-base text-slate-950"
                />
              </div>
            )}

            {error && (
              <p role="alert" className="text-sm font-semibold text-red-700">
                {error}
              </p>
            )}

            <button
              type="submit"
              disabled={busy}
              className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-emerald-700 px-5 py-3 text-base font-semibold text-white hover:bg-emerald-800 disabled:opacity-60 cursor-pointer"
            >
              {isFirstLaunch ? (
                <>
                  <UserPlus className="h-5 w-5" aria-hidden="true" />
                  {busy ? 'Creating Admin Account...' : 'Create Admin Account'}
                </>
              ) : (
                <>
                  <Lock className="h-5 w-5" aria-hidden="true" />
                  {busy ? 'Verifying...' : 'Sign In to Exam Studio'}
                </>
              )}
            </button>
          </form>
        </section>

        {/* Honest security notice as explicitly required */}
        <section className="rounded-xl border border-slate-200 bg-slate-100/80 p-4 text-xs text-slate-700 leading-relaxed flex items-start gap-3">
          <ShieldCheck className="h-5 w-5 text-slate-600 shrink-0 mt-0.5" aria-hidden="true" />
          <div>
            <p className="font-semibold text-slate-900">About Offline Local Login</p>
            <p className="mt-1">
              Passwords are salted and hashed locally with Web Crypto PBKDF2-SHA256 in IndexedDB.
              Because this runs offline in a browser, local login is strictly a workflow convenience
              for separating Lecturer and Exam Officer roles on a shared computer—not strong access
              control. Real confidentiality for exam papers comes from exporting{' '}
              <strong>AES-256 encrypted exam packages</strong> locked with an Exam Code.
            </p>
          </div>
        </section>
      </div>
    </div>
  );
};
