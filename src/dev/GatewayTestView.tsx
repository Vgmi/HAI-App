import React, { useEffect, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { fetchOwnerAisApi, runDevGatewayTestApi } from '../lib/apiClient';
import { auth, signInWithGoogle, signOutFirebase } from '../lib/firebase';
import type { DevGatewayTestResponse, HydratedAiProfile } from '../types';

interface GatewayTestOutcome {
  kind: 'success' | 'error';
  wrongKey: boolean;
  ranAt: string;
  response?: DevGatewayTestResponse;
  errorCode?: string;
  errorMessage?: string;
}

/**
 * Developer-only Model Gateway tester (?dev=1).
 * Calls one of the signed-in user's own AIs through server/lib/gateway.ts (callModel)
 * with a one-line prompt and prints reply, tokens, and estimated cost, plus a
 * "Call with a wrong key" button to verify owner-facing provider_auth error handling.
 */
export const GatewayTestView: React.FC = () => {
  const [user, setUser] = useState<User | null>(auth.currentUser);
  const [authReady, setAuthReady] = useState(false);
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const [ais, setAis] = useState<HydratedAiProfile[]>([]);
  const [loadingAis, setLoadingAis] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [selectedAiId, setSelectedAiId] = useState('');
  const [prompt, setPrompt] = useState('Say hello in one short sentence.');
  const [runningMode, setRunningMode] = useState<'normal' | 'wrong-key' | null>(null);
  const [outcome, setOutcome] = useState<GatewayTestOutcome | null>(null);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
      setOutcome(null);
    });
    return () => unsub();
  }, []);

  const loadMyAis = async () => {
    setLoadingAis(true);
    setLoadError(null);
    try {
      const res = await fetchOwnerAisApi();
      if (!res.ok) {
        setLoadError(res.message || 'Could not load your AIs.');
        setAis([]);
        return;
      }
      setAis(res.data.ais);
      setSelectedAiId((prev) =>
        res.data.ais.some((a) => a.id === prev) ? prev : res.data.ais[0]?.id || ''
      );
    } finally {
      setLoadingAis(false);
    }
  };

  useEffect(() => {
    if (!user) {
      setAis([]);
      setSelectedAiId('');
      return;
    }
    void loadMyAis();
  }, [user]);

  const handleSignIn = async () => {
    setAuthBusy(true);
    setAuthError(null);
    try {
      await signInWithGoogle();
    } catch {
      setAuthError('Google sign-in popup was closed or blocked. Allow popups and try again.');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleRun = async (wrongKey: boolean) => {
    const cleanPrompt = prompt.trim();
    if (!selectedAiId || !cleanPrompt) return;
    setRunningMode(wrongKey ? 'wrong-key' : 'normal');
    setOutcome(null);
    try {
      const res = await runDevGatewayTestApi({
        aiId: selectedAiId,
        prompt: cleanPrompt,
        wrongKey,
      });
      const ranAt = new Date().toLocaleTimeString();
      if (res.ok) {
        setOutcome({
          kind: 'success',
          wrongKey,
          ranAt,
          response: res.data,
        });
      } else {
        setOutcome({
          kind: 'error',
          wrongKey,
          ranAt,
          errorCode: res.code,
          errorMessage: res.message,
        });
      }
    } finally {
      setRunningMode(null);
    }
  };

  if (!authReady) {
    return (
      <div className="rounded-[12px] border border-[var(--line)] bg-[var(--surface)] p-5 text-[13px] text-[var(--fg2)]">
        Checking Firebase session…
      </div>
    );
  }

  if (!user) {
    return (
      <div className="rounded-[12px] border border-[var(--line)] bg-[var(--surface)] p-6 space-y-3">
        <h2 className="text-[16px] font-semibold text-[var(--fg)]">Sign in to test your AIs</h2>
        <p className="text-[13px] text-[var(--fg2)]">
          Sign in with Google so the gateway test can load your AIs and run a real{' '}
          <code className="font-mono">callModel()</code> request on the server.
        </p>
        {authError && (
          <p className="text-[12.5px] text-[var(--danger)] font-medium">{authError}</p>
        )}
        <button
          type="button"
          disabled={authBusy}
          onClick={() => void handleSignIn()}
          className="h-9 px-4 rounded-[9px] bg-[var(--accent)] text-white text-[13px] font-semibold hover:opacity-90 disabled:opacity-50 cursor-pointer"
        >
          {authBusy ? 'Signing in…' : 'Sign in with Google'}
        </button>
      </div>
    );
  }

  const selectedAi = ais.find((a) => a.id === selectedAiId) ?? null;

  return (
    <div className="space-y-5">
      <div className="rounded-[12px] border border-[var(--line)] bg-[var(--surface)] p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="text-[13px] text-[var(--fg2)]">
          Signed in as <span className="font-semibold text-[var(--fg)]">{user.email || user.uid}</span>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={loadingAis}
            onClick={() => void loadMyAis()}
            className="h-8 px-3 rounded-[8px] border border-[var(--line)] bg-[var(--bg)] text-[12.5px] font-medium text-[var(--fg)] hover:bg-[var(--fill)] cursor-pointer"
          >
            {loadingAis ? 'Refreshing…' : 'Reload AIs'}
          </button>
          <button
            type="button"
            onClick={() => void signOutFirebase()}
            className="h-8 px-3 rounded-[8px] text-[12.5px] font-medium text-[var(--fg2)] hover:bg-[var(--fill)] cursor-pointer"
          >
            Sign out
          </button>
        </div>
      </div>

      {loadError && (
        <div
          role="alert"
          className="rounded-[12px] bg-[var(--danger-soft)] border border-[var(--danger)]/30 p-3.5 text-[13px] text-[var(--danger)]"
        >
          {loadError}
        </div>
      )}

      <div className="rounded-[14px] border border-[var(--line)] bg-[var(--bg)] p-5 space-y-4">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label
              htmlFor="gateway-test-ai"
              className="block text-[12px] font-medium text-[var(--fg2)] mb-1.5"
            >
              Choose one of your AIs
            </label>
            <select
              id="gateway-test-ai"
              value={selectedAiId}
              onChange={(e) => setSelectedAiId(e.target.value)}
              disabled={loadingAis || ais.length === 0}
              className="w-full h-10 px-3 rounded-[10px] bg-[var(--fill)] text-[13.5px] text-[var(--fg)]"
            >
              {ais.length === 0 ? (
                <option value="">No AIs found — create one in the AIs tab first</option>
              ) : (
                ais.map((ai) => (
                  <option key={ai.id} value={ai.id}>
                    {ai.name} · {ai.provider} / {ai.model} ({ai.status})
                  </option>
                ))
              )}
            </select>
          </div>

          <div>
            <label
              htmlFor="gateway-test-prompt"
              className="block text-[12px] font-medium text-[var(--fg2)] mb-1.5"
            >
              One-line prompt
            </label>
            <input
              id="gateway-test-prompt"
              type="text"
              maxLength={400}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder="Say hello in one short sentence."
              className="w-full h-10 px-3 rounded-[10px] bg-[var(--fill)] text-[13.5px] text-[var(--fg)]"
            />
          </div>
        </div>

        {selectedAi && (
          <p className="text-[12.5px] text-[var(--fg2)]">
            Selected: <span className="font-semibold text-[var(--fg)]">{selectedAi.name}</span> ·
            provider <span className="font-mono">{selectedAi.provider}</span> · model{' '}
            <span className="font-mono">{selectedAi.model}</span> · key{' '}
            <span className="font-mono">
              {selectedAi.provider === 'hai'
                ? 'GEMINI_API_KEY (platform)'
                : selectedAi.keyId || 'none'}
            </span>
          </p>
        )}

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            disabled={!selectedAiId || !prompt.trim() || runningMode !== null}
            onClick={() => void handleRun(false)}
            className="h-10 px-4 rounded-[10px] bg-[var(--accent)] text-white text-[13.5px] font-semibold hover:opacity-90 disabled:opacity-50 cursor-pointer"
          >
            {runningMode === 'normal' ? 'Calling gateway…' : 'Send prompt'}
          </button>

          <button
            type="button"
            disabled={!selectedAiId || !prompt.trim() || runningMode !== null}
            onClick={() => void handleRun(true)}
            className="h-10 px-4 rounded-[10px] bg-[var(--danger-soft)] text-[var(--danger)] border border-[var(--danger)]/30 text-[13.5px] font-semibold hover:opacity-90 disabled:opacity-50 cursor-pointer"
          >
            {runningMode === 'wrong-key' ? 'Testing wrong key…' : 'Call with a wrong key'}
          </button>
        </div>
      </div>

      {outcome && outcome.kind === 'success' && outcome.response && (
        <section
          aria-label="Gateway call output"
          className="rounded-[14px] border border-[var(--line)] bg-[var(--bg)] p-5 space-y-4"
        >
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <h3 className="text-[14px] font-semibold text-emerald-600 dark:text-emerald-400">
              PASS · Gateway reply received ({outcome.ranAt})
            </h3>
            <span className="font-mono text-[12px] text-[var(--fg2)]">
              {outcome.response.provider} / {outcome.response.model} · {outcome.response.durationMs} ms
            </span>
          </div>

          <div className="rounded-[10px] bg-[var(--fill)]/70 p-3.5 text-[14px] text-[var(--fg)] whitespace-pre-wrap">
            {outcome.response.text || '(empty reply)'}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-[13px]">
            <div className="rounded-[10px] border border-[var(--line)] p-3">
              <p className="text-[11.5px] text-[var(--fg2)]">Tokens in</p>
              <p className="text-[17px] font-bold tabular-nums text-[var(--fg)] mt-0.5">
                {outcome.response.tokensIn}
              </p>
            </div>
            <div className="rounded-[10px] border border-[var(--line)] p-3">
              <p className="text-[11.5px] text-[var(--fg2)]">Tokens out</p>
              <p className="text-[17px] font-bold tabular-nums text-[var(--fg)] mt-0.5">
                {outcome.response.tokensOut}
              </p>
            </div>
            <div className="rounded-[10px] border border-[var(--line)] p-3">
              <p className="text-[11.5px] text-[var(--fg2)]">Cost estimate (USD)</p>
              <p className="text-[17px] font-bold tabular-nums text-[var(--fg)] mt-0.5">
                ${outcome.response.costEstimate.toFixed(6)}
              </p>
            </div>
          </div>
        </section>
      )}

      {outcome && outcome.kind === 'error' && (
        <section
          aria-label="Gateway error output"
          className="rounded-[14px] border border-[var(--danger)]/40 bg-[var(--danger-soft)] p-5 space-y-2"
        >
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <h3 className="text-[14px] font-semibold text-[var(--danger)]">
              {outcome.wrongKey
                ? `Wrong-key test returned typed error (${outcome.ranAt})`
                : `Gateway error (${outcome.ranAt})`}
            </h3>
            <span className="font-mono text-[12px] font-semibold text-[var(--danger)]">
              code: {outcome.errorCode || 'provider_error'}
            </span>
          </div>
          <p className="text-[13.5px] text-[var(--fg)]">{outcome.errorMessage}</p>
        </section>
      )}
    </div>
  );
};
