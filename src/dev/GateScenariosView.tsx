import React, { useState } from 'react';
import {
  FIXED_GATE_NOW_MS,
  runGateScenarios,
  type GateScenarioResult,
} from '../../server/lib/wakeGate';

export const GateScenariosView: React.FC = () => {
  const [results, setResults] = useState<GateScenarioResult[] | null>(null);

  const passedCount = results ? results.filter((r) => r.pass).length : 0;
  const totalCount = results ? results.length : 18;
  const allPassed = Boolean(results && results.length > 0 && passedCount === results.length);

  return (
    <section aria-label="Wake gate scenarios" className="space-y-4">
      <div className="rounded-[12px] border border-[var(--line)] bg-[var(--surface)] p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <p className="text-[14px] font-semibold text-[var(--fg)]">
            Deterministic wake gate verification (18 cases · no model calls · no database)
          </p>
          <p className="text-[12.5px] text-[var(--fg2)] font-mono">
            Fixed clock: {new Date(FIXED_GATE_NOW_MS).toISOString()} · Fixed random: 0.5
          </p>
        </div>

        <button
          type="button"
          onClick={() => setResults(runGateScenarios())}
          className="h-9 px-4 rounded-[9px] bg-[var(--accent)] text-white text-[13px] font-semibold hover:opacity-90 cursor-pointer shrink-0"
        >
          Gate scenarios
        </button>
      </div>

      {results ? (
        <>
          <div
            role="status"
            className={`rounded-[10px] border px-4 py-3 text-[13.5px] font-semibold flex items-center justify-between ${
              allPassed
                ? 'border-[var(--accent)]/40 bg-[var(--accent-soft)] text-[var(--accent)]'
                : 'border-[var(--danger)]/40 bg-[var(--danger-soft)] text-[var(--danger)]'
            }`}
          >
            <span>
              {allPassed ? 'PASS' : 'FAIL'} — {passedCount}/{totalCount} wake gate scenarios passed
            </span>
            <span className="font-mono text-[12px]">evaluateWake(input, now, random)</span>
          </div>

          <div className="overflow-x-auto rounded-[12px] border border-[var(--line)]">
            <table className="w-full text-left border-collapse text-[13px]">
              <thead className="bg-[var(--surface)] border-b border-[var(--line)]">
                <tr>
                  <th className="py-2.5 px-3.5 font-semibold w-[70px]">Result</th>
                  <th className="py-2.5 px-3.5 font-semibold">Scenario</th>
                  <th className="py-2.5 px-3.5 font-semibold">Expected</th>
                  <th className="py-2.5 px-3.5 font-semibold">Actual</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--line)]">
                {results.map((row) => (
                  <tr key={row.id} className="align-top">
                    <td className="py-2.5 px-3.5 font-mono text-[12px] font-bold">
                      <span
                        className={
                          row.pass ? 'text-[var(--accent)]' : 'text-[var(--danger)]'
                        }
                      >
                        {row.pass ? 'PASS' : 'FAIL'}
                      </span>
                    </td>
                    <td className="py-2.5 px-3.5 text-[var(--fg)] font-medium">{row.name}</td>
                    <td className="py-2.5 px-3.5 font-mono text-[12px] text-[var(--fg2)] whitespace-nowrap">
                      {row.expected.decision} ({row.expected.reason})
                    </td>
                    <td className="py-2.5 px-3.5 font-mono text-[12px] text-[var(--fg)] whitespace-nowrap">
                      {row.actual.decision} ({row.actual.reason})
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      ) : (
        <div className="rounded-[12px] border border-dashed border-[var(--line)] p-6 text-center text-[13px] text-[var(--fg2)]">
          Click <strong className="text-[var(--fg)]">Gate scenarios</strong> to run all 18 pure
          wake gate checks and inspect PASS / FAIL outcomes.
        </div>
      )}
    </section>
  );
};
