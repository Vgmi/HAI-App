import React, { useMemo, useState } from 'react';
import { COMPOSITE_INDEXES, DATA_MODEL_COLLECTIONS } from './dataModelTable';
import { GateScenariosView } from './GateScenariosView';
import { GatewayTestView } from './GatewayTestView';
import { RULES_TEST_SPECS } from './rulesTestRunner';
import { RulesTestView } from './RulesTestView';

type FilterMode = 'all' | 'client' | 'server';
type DevTab = 'gate' | 'gateway' | 'rules' | 'data-model';

function getInitialDevTab(): DevTab {
  if (typeof window === 'undefined') return 'gate';
  const params = new URLSearchParams(window.location.search);
  const raw = params.get('tab');
  if (raw === 'data') return 'data-model';
  if (raw === 'rules') return 'rules';
  if (raw === 'gateway') return 'gateway';
  return 'gate';
}

/**
 * Developer-only test panel rendered strictly when ?dev=1 is set in development.
 * Includes the Task 4 live client-SDK Rules test page and the Task 2 Data Model access table.
 */
export const DataModelDevPanel: React.FC = () => {
  const [tab, setTab] = useState<DevTab>(() => getInitialDevTab());
  const [filter, setFilter] = useState<FilterMode>('all');

  const rows = useMemo(() => {
    if (filter === 'client') {
      return DATA_MODEL_COLLECTIONS.filter((entry) => entry.access !== 'SERVER-ONLY');
    }
    if (filter === 'server') {
      return DATA_MODEL_COLLECTIONS.filter((entry) => entry.access === 'SERVER-ONLY');
    }
    return DATA_MODEL_COLLECTIONS;
  }, [filter]);

  const serverOnlyCount = useMemo(
    () => DATA_MODEL_COLLECTIONS.filter((entry) => entry.access === 'SERVER-ONLY').length,
    []
  );

  return (
    <main className="min-h-[100dvh] w-full bg-[var(--bg)] text-[var(--fg)] px-6 py-8">
      <div className="max-w-5xl mx-auto space-y-6">
        <header className="flex flex-wrap items-end justify-between gap-4 border-b border-[var(--line)] pb-4">
          <div>
            <p className="text-[12px] font-medium text-[var(--fg2)]">
              HAI Developer Panel (?dev=1) · Wake Gate, Model Gateway, Firestore Rules &amp; Data Model
            </p>
            <h1 className="text-[22px] font-bold tracking-tight mt-1">
              {tab === 'gate'
                ? 'Gate scenarios — Pure Wake Gate Verification'
                : tab === 'gateway'
                  ? 'Model gateway — Live AI Call & Wrong-Key Test'
                  : tab === 'rules'
                    ? 'Rules test — Firestore Security Verification'
                    : 'Firestore Data Model — Collection Access Table'}
            </h1>
            <p className="text-[13px] text-[var(--fg2)] mt-1">
              {tab === 'gate'
                ? 'Runs all 18 pure evaluateWake(input, now, random) scenarios with a fixed clock and prints PASS or FAIL with zero model calls.'
                : tab === 'gateway'
                  ? 'Calls one of your AIs through server/lib/gateway.ts (callModel) and prints reply, tokens, cost estimate, and owner-facing errors.'
                  : tab === 'rules'
                    ? `Runs ${RULES_TEST_SPECS.length} live client-SDK attempts against deployed Firebase Firestore security rules.`
                    : `${DATA_MODEL_COLLECTIONS.length} collections (${DATA_MODEL_COLLECTIONS.length - serverOnlyCount} client-readable, ${serverOnlyCount} server-only) · ${COMPOSITE_INDEXES.length} composite indexes`}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2" role="tablist" aria-label="Developer tools">
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'gate'}
              onClick={() => setTab('gate')}
              className={`h-8 px-3.5 rounded-[8px] text-[12.5px] font-semibold border transition-colors cursor-pointer ${
                tab === 'gate'
                  ? 'bg-[var(--ink)] text-[var(--ink-fg)] border-[var(--ink)]'
                  : 'bg-[var(--bg)] text-[var(--fg2)] border-[var(--line)] hover:text-[var(--fg)]'
              }`}
            >
              Gate scenarios
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'gateway'}
              onClick={() => setTab('gateway')}
              className={`h-8 px-3.5 rounded-[8px] text-[12.5px] font-semibold border transition-colors cursor-pointer ${
                tab === 'gateway'
                  ? 'bg-[var(--ink)] text-[var(--ink-fg)] border-[var(--ink)]'
                  : 'bg-[var(--bg)] text-[var(--fg2)] border-[var(--line)] hover:text-[var(--fg)]'
              }`}
            >
              Model gateway
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'rules'}
              onClick={() => setTab('rules')}
              className={`h-8 px-3.5 rounded-[8px] text-[12.5px] font-semibold border transition-colors cursor-pointer ${
                tab === 'rules'
                  ? 'bg-[var(--ink)] text-[var(--ink-fg)] border-[var(--ink)]'
                  : 'bg-[var(--bg)] text-[var(--fg2)] border-[var(--line)] hover:text-[var(--fg)]'
              }`}
            >
              Rules test
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'data-model'}
              onClick={() => setTab('data-model')}
              className={`h-8 px-3.5 rounded-[8px] text-[12.5px] font-semibold border transition-colors cursor-pointer ${
                tab === 'data-model'
                  ? 'bg-[var(--ink)] text-[var(--ink-fg)] border-[var(--ink)]'
                  : 'bg-[var(--bg)] text-[var(--fg2)] border-[var(--line)] hover:text-[var(--fg)]'
              }`}
            >
              Data model table
            </button>
          </div>
        </header>

        {tab === 'gate' ? (
          <GateScenariosView />
        ) : tab === 'gateway' ? (
          <GatewayTestView />
        ) : tab === 'rules' ? (
          <RulesTestView />
        ) : (
          <>
            <div className="flex items-center justify-end gap-2" role="group" aria-label="Filter collections">
              {(
                [
                  ['all', 'All'],
                  ['client', 'Client-read'],
                  ['server', 'Server-only'],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setFilter(key)}
                  aria-pressed={filter === key}
                  className={`h-8 px-3 rounded-[8px] text-[12.5px] font-medium border transition-colors cursor-pointer ${
                    filter === key
                      ? 'bg-[var(--ink)] text-[var(--ink-fg)] border-[var(--ink)]'
                      : 'bg-[var(--bg)] text-[var(--fg2)] border-[var(--line)] hover:text-[var(--fg)]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <section aria-label="Collection access matrix">
              <div className="overflow-x-auto rounded-[12px] border border-[var(--line)]">
                <table className="w-full text-left border-collapse text-[13px]">
                  <thead className="bg-[var(--surface)] border-b border-[var(--line)]">
                    <tr>
                      <th className="py-2.5 px-3.5 font-semibold">Collection</th>
                      <th className="py-2.5 px-3.5 font-semibold">Access</th>
                      <th className="py-2.5 px-3.5 font-semibold">Who reads</th>
                      <th className="py-2.5 px-3.5 font-semibold">Who writes</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--line)]">
                    {rows.map((row) => (
                      <tr key={row.collection} className="align-top">
                        <td className="py-2.5 px-3.5 font-mono text-[12px] text-[var(--fg)] whitespace-nowrap">
                          {row.collection}
                        </td>
                        <td className="py-2.5 px-3.5 font-mono text-[11.5px] whitespace-nowrap">
                          <span
                            className={
                              row.access === 'SERVER-ONLY'
                                ? 'text-[var(--danger)] font-semibold'
                                : 'text-[var(--accent)] font-semibold'
                            }
                          >
                            {row.access}
                          </span>
                        </td>
                        <td className="py-2.5 px-3.5 text-[var(--fg)]">{row.whoReads}</td>
                        <td className="py-2.5 px-3.5 text-[var(--fg2)]">
                          {row.whoWrites}
                          {row.notes ? ` · ${row.notes}` : ''}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            <section aria-label="Required composite indexes" className="space-y-3">
              <h2 className="text-[16px] font-semibold">Required Composite Indexes</h2>
              <div className="overflow-x-auto rounded-[12px] border border-[var(--line)]">
                <table className="w-full text-left border-collapse text-[13px]">
                  <thead className="bg-[var(--surface)] border-b border-[var(--line)]">
                    <tr>
                      <th className="py-2.5 px-3.5 font-semibold">Collection</th>
                      <th className="py-2.5 px-3.5 font-semibold">Fields</th>
                      <th className="py-2.5 px-3.5 font-semibold">Query purpose</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--line)]">
                    {COMPOSITE_INDEXES.map((idx, i) => (
                      <tr key={`${idx.collection}-${i}`} className="align-top">
                        <td className="py-2.5 px-3.5 font-mono text-[12px] whitespace-nowrap">
                          {idx.collection}
                        </td>
                        <td className="py-2.5 px-3.5 font-mono text-[12px] text-[var(--fg2)]">
                          {idx.fields.join(', ')}
                        </td>
                        <td className="py-2.5 px-3.5 text-[var(--fg)]">{idx.purpose}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          </>
        )}
      </div>
    </main>
  );
};
