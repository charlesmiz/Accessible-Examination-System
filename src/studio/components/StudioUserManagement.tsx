import React, { useState } from 'react';
import { Trash2, UserPlus } from 'lucide-react';
import { hashPassword } from '../../crypto/cryptoUtils';
import { StudioRole, StudioUser } from '../../types/exam';

interface StudioUserManagementProps {
  currentUser: StudioUser;
  users: StudioUser[];
  onSaveUsers: (nextUsers: StudioUser[]) => Promise<void>;
}

const ROLE_LABELS: Record<StudioRole, string> = {
  admin: 'Admin',
  exam_officer: 'Exam Officer',
  lecturer: 'Lecturer',
};

export const StudioUserManagement: React.FC<StudioUserManagementProps> = ({
  currentUser,
  users,
  onSaveUsers,
}) => {
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [role, setRole] = useState<StudioRole>('lecturer');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const handleAddUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    const cleanUser = username.trim().toLowerCase();
    if (cleanUser.length < 3) {
      setError('Username must be at least 3 characters.');
      return;
    }
    if (users.some((u) => u.username.toLowerCase() === cleanUser)) {
      setError(`Username "${cleanUser}" already exists.`);
      return;
    }
    if (!displayName.trim()) {
      setError('Enter the user full name.');
      return;
    }
    if (password.length < 8) {
      setError('Password must be at least 8 characters.');
      return;
    }

    setSaving(true);
    try {
      const passwordHash = await hashPassword(password);
      const next: StudioUser = {
        id: `usr-${Date.now()}`,
        username: cleanUser,
        displayName: displayName.trim(),
        role,
        passwordHash,
        createdAt: new Date().toISOString(),
      };
      await onSaveUsers([...users, next]);
      setUsername('');
      setDisplayName('');
      setPassword('');
      setRole('lecturer');
    } finally {
      setSaving(false);
    }
  };

  const handleRoleChange = async (userId: string, nextRole: StudioRole) => {
    const adminCount = users.filter((u) => u.role === 'admin').length;
    const target = users.find((u) => u.id === userId);
    if (target?.role === 'admin' && nextRole !== 'admin' && adminCount <= 1) {
      setError('At least one Admin account must remain.');
      return;
    }
    setError('');
    await onSaveUsers(users.map((u) => (u.id === userId ? { ...u, role: nextRole } : u)));
  };

  const handleDeleteUser = async (userId: string) => {
    if (userId === currentUser.id) {
      setError('You cannot delete the currently signed-in account.');
      return;
    }
    const target = users.find((u) => u.id === userId);
    const adminCount = users.filter((u) => u.role === 'admin').length;
    if (target?.role === 'admin' && adminCount <= 1) {
      setError('Cannot remove the only Admin account.');
      return;
    }
    setError('');
    await onSaveUsers(users.filter((u) => u.id !== userId));
  };

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-950">
          Studio Accounts &amp; Role Permissions
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          Local accounts control preparation workflows in Exam Studio. Invigilators use PINs in
          Exam Station, and blind candidates take exams with audio only (no login).
        </p>
      </div>

      {/* Role Reference Strip */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-4">
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-sm font-bold text-slate-950">Lecturer (Studio)</p>
          <p className="mt-1 text-xs text-slate-600 leading-relaxed">
            Create, type, import, and edit questions; fix audio readiness warnings; mark individual
            questions Approved.
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-sm font-bold text-slate-950">Exam Officer (Studio)</p>
          <p className="mt-1 text-xs text-slate-600 leading-relaxed">
            Final exam approval, candidate list &amp; accommodations, encrypted package export, and
            result consolidation.
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-sm font-bold text-slate-950">Invigilator (Station)</p>
          <p className="mt-1 text-xs text-slate-600 leading-relaxed">
            Loads encrypted exam package with Exam Code, starts/pauses/resumes exams using an
            invigilator PIN.
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-sm font-bold text-slate-950">Candidate (Station)</p>
          <p className="mt-1 text-xs text-slate-600 leading-relaxed">
            Audio-only home-row keyboard interface. Zero login, zero mouse, zero access to scores or
            answer keys.
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-8 lg:grid-cols-12 items-start">
        {/* Existing Users */}
        <section className="lg:col-span-7 rounded-xl border border-slate-200 bg-white overflow-hidden">
          <div className="border-b border-slate-200 px-5 py-4">
            <h2 className="text-base font-bold text-slate-950">
              Local Studio Users ({users.length})
            </h2>
          </div>

          <div className="divide-y divide-slate-200">
            {users.map((u) => (
              <div
                key={u.id}
                className="flex flex-wrap items-center justify-between gap-4 px-5 py-3.5"
              >
                <div>
                  <p className="text-sm font-semibold text-slate-950">
                    {u.displayName}{' '}
                    {u.id === currentUser.id && (
                      <span className="text-xs font-normal text-emerald-800">(You)</span>
                    )}
                  </p>
                  <p className="text-xs text-slate-600 font-mono">
                    @{u.username} · {ROLE_LABELS[u.role]}
                  </p>
                </div>

                <div className="flex items-center gap-3">
                  <select
                    aria-label={`Role for ${u.displayName}`}
                    value={u.role}
                    onChange={(e) => void handleRoleChange(u.id, e.target.value as StudioRole)}
                    className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-900"
                  >
                    <option value="lecturer">Lecturer</option>
                    <option value="exam_officer">Exam Officer</option>
                    <option value="admin">Admin</option>
                  </select>

                  <button
                    type="button"
                    disabled={u.id === currentUser.id}
                    onClick={() => void handleDeleteUser(u.id)}
                    className="p-2 text-slate-400 hover:text-red-700 disabled:opacity-30 cursor-pointer"
                    title="Delete user"
                  >
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                    <span className="sr-only">Delete {u.displayName}</span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* Add User Form */}
        <section className="lg:col-span-5 rounded-xl border border-slate-200 bg-white p-6 space-y-4">
          <h2 className="text-base font-bold text-slate-950">Add New Studio User</h2>

          <form onSubmit={(e) => void handleAddUser(e)} className="space-y-4">
            <div>
              <label htmlFor="new-user-username" className="block text-sm font-semibold text-slate-800">
                Username
              </label>
              <input
                id="new-user-username"
                type="text"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="e.g. dr.bello"
                className="mt-1.5 w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm"
              />
            </div>

            <div>
              <label htmlFor="new-user-name" className="block text-sm font-semibold text-slate-800">
                Full Name
              </label>
              <input
                id="new-user-name"
                type="text"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="e.g. Dr. Ibrahim Bello"
                className="mt-1.5 w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm"
              />
            </div>

            <div>
              <label htmlFor="new-user-role" className="block text-sm font-semibold text-slate-800">
                Role
              </label>
              <select
                id="new-user-role"
                value={role}
                onChange={(e) => setRole(e.target.value as StudioRole)}
                className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm"
              >
                <option value="lecturer">Lecturer (create/edit/import questions)</option>
                <option value="exam_officer">Exam Officer (approve/export/results)</option>
                <option value="admin">Admin (full access + user management)</option>
              </select>
            </div>

            <div>
              <label htmlFor="new-user-password" className="block text-sm font-semibold text-slate-800">
                Password (min 8 characters)
              </label>
              <input
                id="new-user-password"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Set temporary password"
                className="mt-1.5 w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm"
              />
            </div>

            {error && (
              <p role="alert" className="text-sm font-semibold text-red-700">
                {error}
              </p>
            )}

            <button
              type="submit"
              disabled={saving}
              className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-60 cursor-pointer"
            >
              <UserPlus className="h-4 w-4" aria-hidden="true" />
              {saving ? 'Adding User...' : 'Create User'}
            </button>
          </form>
        </section>
      </div>
    </div>
  );
};
