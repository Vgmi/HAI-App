import React, { useState } from 'react';
import { MIN_AGE } from '../config';

interface FirstRunSetupProps {
  initialDisplayName: string;
  initialUsername: string;
  email: string;
  busy: boolean;
  error: string | null;
  onSubmit: (payload: {
    displayName: string;
    username: string;
    confirmAdult: boolean;
    tz: string;
  }) => void;
  onSignOut: () => void;
}

const USERNAME_CLIENT_REGEX = /^[a-z0-9_]{3,20}$/;

export const FirstRunSetup: React.FC<FirstRunSetupProps> = ({
  initialDisplayName,
  initialUsername,
  email,
  busy,
  error,
  onSubmit,
  onSignOut,
}) => {
  const [displayName, setDisplayName] = useState(initialDisplayName.slice(0, 40));
  const [username, setUsername] = useState(
    initialUsername.toLowerCase().replace(/[^a-z0-9_]/g, '').slice(0, 20)
  );
  const [confirmAdult, setConfirmAdult] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = displayName.trim();
    const cleanUsername = username.trim().toLowerCase();

    if (cleanName.length < 1 || cleanName.length > 40) {
      setLocalError('Display name must be between 1 and 40 characters.');
      return;
    }
    if (!USERNAME_CLIENT_REGEX.test(cleanUsername)) {
      setLocalError('Username must be 3–20 characters using only a–z, 0–9, and underscore.');
      return;
    }
    if (!confirmAdult) {
      setLocalError(`You must confirm you are ${MIN_AGE} or older to continue.`);
      return;
    }

    let detectedTz = 'UTC';
    try {
      detectedTz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
    } catch {
      detectedTz = 'UTC';
    }

    setLocalError(null);
    onSubmit({
      displayName: cleanName,
      username: cleanUsername,
      confirmAdult: true,
      tz: detectedTz,
    });
  };

  const activeError = localError || error;

  return (
    <main
      aria-label="Complete your HAI profile"
      className="min-h-[100dvh] w-full bg-[var(--surface)] text-[var(--fg)] flex items-center justify-center px-4 py-8"
    >
      <div className="w-full max-w-[420px] rounded-[16px] bg-[var(--bg)] border border-[var(--line)] p-6 space-y-5">
        <header className="space-y-1">
          <p className="text-[13px] font-bold tracking-tight text-[var(--fg)]">HAI</p>
          <h1 className="text-[20px] font-bold tracking-tight text-[var(--fg)]">
            Set up your profile
          </h1>
          <p className="text-[13px] text-[var(--fg2)]">
            Signed in as {email || 'your Google account'}. Choose how people see you in shared
            chats.
          </p>
        </header>

        <form onSubmit={handleSubmit} className="space-y-4" noValidate>
          <div>
            <div className="flex items-center justify-between mb-1">
              <label
                htmlFor="setup-display-name"
                className="text-[12.5px] font-medium text-[var(--fg2)]"
              >
                Display name
              </label>
              <span className="text-[11.5px] text-[var(--fg3)] tabular-nums">
                {displayName.trim().length} / 40
              </span>
            </div>
            <input
              id="setup-display-name"
              type="text"
              required
              maxLength={40}
              value={displayName}
              onChange={(e) => {
                setDisplayName(e.target.value);
                setLocalError(null);
              }}
              placeholder="e.g. Lena Hartmann"
              className="w-full h-10 px-3 rounded-[10px] bg-[var(--fill)] text-[14px] text-[var(--fg)] border border-transparent focus:border-[var(--accent)] focus:outline-none"
            />
          </div>

          <div>
            <div className="flex items-center justify-between mb-1">
              <label
                htmlFor="setup-username"
                className="text-[12.5px] font-medium text-[var(--fg2)]"
              >
                Username
              </label>
              <span className="text-[11.5px] text-[var(--fg3)]">a–z, 0–9, _</span>
            </div>
            <div className="relative flex items-center">
              <span className="absolute left-3 text-[14px] text-[var(--fg2)] select-none">@</span>
              <input
                id="setup-username"
                type="text"
                required
                minLength={3}
                maxLength={20}
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                value={username}
                onChange={(e) => {
                  setUsername(e.target.value.toLowerCase());
                  setLocalError(null);
                }}
                placeholder="lenah"
                className="w-full h-10 pl-7 pr-3 rounded-[10px] bg-[var(--fill)] text-[14px] text-[var(--fg)] border border-transparent focus:border-[var(--accent)] focus:outline-none"
              />
            </div>
            <p className="text-[11.5px] text-[var(--fg2)] mt-1">
              Saved in lowercase. People can find you by @{username || 'username'}.
            </p>
          </div>

          <label
            htmlFor="setup-confirm-adult"
            className="flex items-start gap-2.5 p-3 rounded-[10px] bg-[var(--fill)] cursor-pointer select-none"
          >
            <input
              id="setup-confirm-adult"
              type="checkbox"
              checked={confirmAdult}
              onChange={(e) => {
                setConfirmAdult(e.target.checked);
                setLocalError(null);
              }}
              className="mt-0.5 w-4 h-4 accent-[var(--accent)] cursor-pointer"
            />
            <span className="text-[13px] text-[var(--fg)] leading-snug">
              I am {MIN_AGE} or older
            </span>
          </label>

          {activeError && (
            <p
              role="alert"
              className="text-[12.5px] text-[var(--danger)] bg-[var(--danger-soft)] rounded-[10px] px-3 py-2"
            >
              {activeError}
            </p>
          )}

          <button
            type="submit"
            disabled={busy}
            className="w-full h-10 rounded-[10px] bg-[var(--accent)] text-white text-[14px] font-semibold hover:opacity-90 transition-opacity cursor-pointer disabled:opacity-60"
          >
            {busy ? 'Creating profile…' : 'Continue to HAI'}
          </button>
        </form>

        <div className="pt-2 border-t border-[var(--line)] flex items-center justify-between text-[12.5px]">
          <span className="text-[var(--fg2)]">Wrong account?</span>
          <button
            type="button"
            disabled={busy}
            onClick={onSignOut}
            className="text-[var(--fg)] font-medium hover:underline cursor-pointer disabled:opacity-60"
          >
            Sign out
          </button>
        </div>
      </div>
    </main>
  );
};
