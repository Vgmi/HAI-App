import React, { useEffect, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { api } from '../lib/api';
import { auth, db, signInWithGoogle, signOutFirebase } from '../lib/firebase';
import {
  discoverMemberChatIds,
  RULES_TEST_SPECS,
  runClientRulesTests,
  type RulesTestResult,
} from './rulesTestRunner';

/**
 * Developer-only Firebase Firestore Security Rules test page (?dev=1).
 * Executes all 14 client-SDK read/write checks directly against Firestore
 * and prints PASS when each outcome matches the Task 4 security specification.
 */
export const RulesTestView: React.FC = () => {
  const [user, setUser] = useState<User | null>(auth.currentUser);
  const [authReady, setAuthReady] = useState<boolean>(false);
  const [authBusy, setAuthBusy] = useState<boolean>(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const [discoveredChats, setDiscoveredChats] = useState<string[]>([]);
  const [myChatId, setMyChatId] = useState<string>('');
  const [discoveringChats, setDiscoveringChats] = useState<boolean>(false);
  const [fixtureBusy, setFixtureBusy] = useState<boolean>(false);
  const [fixtureNote, setFixtureNote] = useState<string | null>(null);

  const [running, setRunning] = useState<boolean>(false);
  const [results, setResults] = useState<RulesTestResult[] | null>(null);
  const [lastRunAt, setLastRunAt] = useState<string | null>(null);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
      setResults(null);
      setFixtureNote(null);
    });
    return () => unsub();
  }, []);

  useEffect(() => {
    if (!user) {
      setDiscoveredChats([]);
      setMyChatId('');
      return;
    }
    let cancelled = false;
    setDiscoveringChats(true);
    void discoverMemberChatIds(db, user.uid).then((ids) => {
      if (cancelled) return;
      setDiscoveredChats(ids);
      setMyChatId((prev) => prev || ids[0] || '');
      setDiscoveringChats(false);
    });
    return () => {
      cancelled = true;
    };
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

  const handleSignOut = async () => {
    setAuthBusy(true);
    try {
      await signOutFirebase();
    } finally {
      setAuthBusy(false);
    }
  };

  const ensureSandboxChat = async (): Promise<string> => {
    setFixtureBusy(true);
    setFixtureNote(null);
    try {
      const res = await api<{ chatId: string }>('/api/dev/rules-test-fixture', {});
      if (res.ok) {
        const cid = res.data.chatId;
        setMyChatId(cid);
        setDiscoveredChats((prev) => (prev.includes(cid) ? prev : [cid, ...prev]));
        setFixtureNote(`Sandbox chat ${cid} ready via server Admin SDK.`);
        return cid;
      }
      setFixtureNote(
        `Could not auto-create sandbox chat (${res.message}). Enter an existing chat ID if available.`
      );
      return '';
    } finally {
      setFixtureBusy(false);
    }
  };

  const handleRunTests = async () => {
    if (!user || running) return;
    setRunning(true);
    try {
      let activeChatId = myChatId.trim();
      if (!activeChatId) {
        activeChatId = await ensureSandboxChat();
      }
      const nextResults = await runClientRulesTests({
        db,
        uid: user.uid,
        myChatId: activeChatId,
      });
      setResults(nextResults);
      setLastRunAt(new Date().toLocaleTimeString());
    } finally {
      setRunning(false);
    }
  };

  const passCount = results ? results.filter((r) => r.pass).length : 0;
  const totalCount = RULES_TEST_SPECS.length;

  return (
    <div className="space-y-6">
      {/* Firebase Auth & Target Chat Controls */}
      <section
        aria-label="Rules test session controls"
        className="rounded-[12px] border border-[var(--line)] bg-[var(--surface)] p-4 space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-[12px] font-medium text-[var(--fg2)]">Firebase Client SDK Session</p>
            {!authReady ? (
              <p className="text-[13px] text-[var(--fg2)] mt-0.5">Checking Firebase sign-in…</p>
            ) : user ? (
              <p className="text-[13px] text-[var(--fg)] mt-0.5">
                Signed in as <span className="font-semibold">{user.email || user.displayName}</span>{' '}
                <span className="font-mono text-[11.5px] text-[var(--fg2)]">({user.uid})</span>
              </p>
            ) : (
              <p className="text-[13px] text-[var(--fg2)] mt-0.5">
                Sign in with Google to run all 14 live Firestore rules checks as an authenticated client.
              </p>
            )}
          </div>

          <div className="flex items-center gap-2">
            {user ? (
              <>
                <button
                  type="button"
                  onClick={handleSignOut}
                  disabled={authBusy}
                  className="h-9 px-3.5 rounded-[8px] text-[12.5px] font-medium border border-[var(--line)] bg-[var(--bg)] text-[var(--fg2)] hover:text-[var(--fg)] transition-colors cursor-pointer disabled:opacity-50"
                >
                  Sign out
                </button>
                <button
                  type="button"
                  onClick={handleRunTests}
                  disabled={running || fixtureBusy}
                  className="h-9 px-4 rounded-[8px] text-[13px] font-semibold bg-[var(--ink)] text-[var(--ink-fg)] hover:opacity-90 transition-opacity cursor-pointer disabled:opacity-50"
                >
                  {running ? 'Running 14 checks…' : 'Run all 14 rules tests'}
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={handleSignIn}
                disabled={authBusy}
                className="h-9 px-4 rounded-[8px] text-[13px] font-semibold bg-[var(--ink)] text-[var(--ink-fg)] hover:opacity-90 transition-opacity cursor-pointer disabled:opacity-50"
              >
                {authBusy ? 'Signing in…' : 'Sign in with Google'}
              </button>
            )}
          </div>
        </div>

        {authError && (
          <p className="text-[12.5px] text-[var(--danger)]" role="alert">
            {authError}
          </p>
        )}

        {user && (
          <div className="pt-3 border-t border-[var(--line)] space-y-2.5">
            <div className="flex flex-wrap items-end gap-3">
              <div className="flex-1 min-w-[240px]">
                <label
                  htmlFor="rules-test-chat-id"
                  className="block text-[12px] font-medium text-[var(--fg2)] mb-1"
                >
                  Your chat ID for member checks (6–9)
                </label>
                <input
                  id="rules-test-chat-id"
                  type="text"
                  value={myChatId}
                  onChange={(e) => setMyChatId(e.target.value)}
                  placeholder={
                    discoveringChats
                      ? 'Looking up chats where you are a member…'
                      : 'Auto-created on run, or enter an existing chats/{chatId}'
                  }
                  className="w-full h-9 px-3 rounded-[8px] border border-[var(--line)] bg-[var(--bg)] text-[13px] font-mono text-[var(--fg)] focus:outline-none focus:border-[var(--accent)]"
                />
              </div>

              <button
                type="button"
                onClick={() => void ensureSandboxChat()}
                disabled={fixtureBusy || running}
                className="h-9 px-3.5 rounded-[8px] text-[12.5px] font-medium border border-[var(--line)] bg-[var(--bg)] text-[var(--fg)] hover:bg-[var(--fill)] transition-colors cursor-pointer disabled:opacity-50"
              >
                {fixtureBusy ? 'Preparing…' : 'Prepare sandbox chat'}
              </button>
            </div>

            {discoveredChats.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11.5px] text-[var(--fg2)]">Detected chats:</span>
                {discoveredChats.map((cid) => (
                  <button
                    key={cid}
                    type="button"
                    onClick={() => setMyChatId(cid)}
                    className={`h-7 px-2.5 rounded-[6px] font-mono text-[11.5px] border cursor-pointer transition-colors ${
                      myChatId === cid
                        ? 'border-[var(--accent)] bg-[var(--bg)] text-[var(--accent)] font-semibold'
                        : 'border-[var(--line)] bg-[var(--bg)] text-[var(--fg2)] hover:text-[var(--fg)]'
                    }`}
                  >
                    {cid}
                  </button>
                ))}
              </div>
            )}

            {fixtureNote && <p className="text-[12px] text-[var(--fg2)]">{fixtureNote}</p>}
          </div>
        )}
      </section>

      {/* Summary Banner */}
      {results && (
        <section
          aria-label="Rules test summary"
          className="flex flex-wrap items-center justify-between gap-3 rounded-[10px] border border-[var(--line)] bg-[var(--surface)] px-4 py-3"
        >
          <div className="flex items-center gap-2.5">
            <span
              className={`font-mono text-[13px] font-bold ${
                passCount === totalCount ? 'text-[var(--accent)]' : 'text-[var(--danger)]'
              }`}
            >
              {passCount} / {totalCount} PASS
            </span>
            <span className="text-[12.5px] text-[var(--fg2)]">
              {passCount === totalCount
                ? 'Every client-SDK check matched the expected Firestore security rule.'
                : 'Some checks did not pass — review the detail column below.'}
            </span>
          </div>
          {lastRunAt && (
            <span className="text-[11.5px] font-mono text-[var(--fg2)]">Last run: {lastRunAt}</span>
          )}
        </section>
      )}

      {/* Results Table */}
      <section aria-label="Firestore security rules test matrix">
        <div className="overflow-x-auto rounded-[12px] border border-[var(--line)]">
          <table className="w-full text-left border-collapse text-[13px]">
            <thead className="bg-[var(--surface)] border-b border-[var(--line)]">
              <tr>
                <th className="py-2.5 px-3 font-semibold w-10">#</th>
                <th className="py-2.5 px-3 font-semibold">Client SDK attempt</th>
                <th className="py-2.5 px-3 font-semibold">Target path</th>
                <th className="py-2.5 px-3 font-semibold">Expected</th>
                <th className="py-2.5 px-3 font-semibold">Status</th>
                <th className="py-2.5 px-3 font-semibold">Detail</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--line)]">
              {RULES_TEST_SPECS.map((spec) => {
                const res = results?.find((r) => r.id === spec.id);
                const statusLabel = !res
                  ? 'PENDING'
                  : res.pass
                    ? 'PASS'
                    : res.actual === 'skipped'
                      ? 'NEEDS CHAT'
                      : 'FAIL';
                const statusColor = !res
                  ? 'text-[var(--fg2)]'
                  : res.pass
                    ? 'text-[var(--accent)] font-bold'
                    : res.actual === 'skipped'
                      ? 'text-[var(--fg2)] font-semibold'
                      : 'text-[var(--danger)] font-bold';

                return (
                  <tr key={spec.id} className="align-top">
                    <td className="py-2.5 px-3 font-mono text-[12px] text-[var(--fg2)]">
                      ({spec.id})
                    </td>
                    <td className="py-2.5 px-3 text-[var(--fg)] font-medium">{spec.label}</td>
                    <td className="py-2.5 px-3 font-mono text-[11.5px] text-[var(--fg2)] whitespace-nowrap">
                      {res ? res.targetPath : spec.targetPath}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-[12px] whitespace-nowrap">
                      <span
                        className={
                          spec.expected === 'denied'
                            ? 'text-[var(--danger)]'
                            : 'text-[var(--accent)]'
                        }
                      >
                        {spec.expected}
                      </span>
                    </td>
                    <td className={`py-2.5 px-3 font-mono text-[12px] whitespace-nowrap ${statusColor}`}>
                      {statusLabel}
                    </td>
                    <td className="py-2.5 px-3 text-[12.5px] text-[var(--fg2)]">
                      {res ? (
                        <>
                          {res.detail}
                          {res.durationMs > 0 ? (
                            <span className="font-mono text-[11px] ml-2">({res.durationMs}ms)</span>
                          ) : null}
                        </>
                      ) : (
                        'Not run yet'
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};
