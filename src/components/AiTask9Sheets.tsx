import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  BarChart3,
  Check,
  Clock,
  CreditCard,
  MessageSquare,
  Pencil,
  Plus,
  Receipt,
  RefreshCw,
  Sparkles,
  Store,
  Trash2,
  X,
} from 'lucide-react';
import {
  AI_ABOUT_MAX_CHARS,
  AI_NAME_MAX_CHARS,
  AI_ROLE_MAX_CHARS,
  MODEL_ALLOWLIST,
  MODEL_PRICES,
  PERSONALITY_DESC_MAX_CHARS,
  PERSONALITY_INSTRUCTIONS_MAX_CHARS,
  PERSONALITY_NAME_MAX_CHARS,
  PLANS,
  WARN_AT_PERCENT,
  WARN_AT_PERCENT_MAX,
  WARN_AT_PERCENT_MIN,
} from '../config';
import type {
  AIMember,
  AiProvider,
  AiTriggerMode,
  AiUsageResponse,
  AiWhoCanAsk,
  KeyMetaDoc,
  KeyProvider,
  PersonalityItem,
  PlanStatusResponse,
  UpdateAiLimitsRequest,
  UpdateAiRequest,
  UserPlan,
} from '../types';
import { Avatar } from './Avatar';

export const PROVIDER_LABELS: Record<AiProvider, string> = {
  hai: 'HAI Platform (Gemini · no personal key)',
  google: 'Google Gemini (BYO key)',
  openai: 'OpenAI (BYO key)',
  anthropic: 'Anthropic (BYO key)',
};

export function formatEstimatedPricingHint(model: string): string {
  const price = MODEL_PRICES[model];
  if (!price || (price.inputPerMillion === 0 && price.outputPerMillion === 0)) {
    return 'Cost estimate unavailable';
  }
  return `Estimate: $${price.inputPerMillion.toFixed(2)} in / $${price.outputPerMillion.toFixed(2)} out per 1M tokens`;
}

/* ============================================================================
 * 1. Minimal 'New personality' Sheet (also supports editing custom personalities)
 * ============================================================================ */

export const NewPersonalitySheet: React.FC<{
  open: boolean;
  editing?: PersonalityItem | null;
  busy?: boolean;
  onClose: () => void;
  onSave: (payload: {
    id?: string;
    name: string;
    desc: string;
    instructions: string;
  }) => Promise<boolean> | boolean;
}> = ({ open, editing = null, busy = false, onClose, onSave }) => {
  const [name, setName] = useState('');
  const [desc, setDesc] = useState('');
  const [instructions, setInstructions] = useState('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    if (editing) {
      setName(editing.name);
      setDesc(editing.desc);
      setInstructions(editing.instructions);
    } else {
      setName('');
      setDesc('');
      setInstructions('');
    }
    setError(null);
  }, [open, editing]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-end md:items-center justify-center p-0 md:p-4">
      <div
        className="fixed inset-0 bg-black/45"
        onClick={onClose}
        aria-hidden="true"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={editing ? 'Edit personality' : 'New personality'}
        className="relative z-10 w-full md:max-w-[480px] rounded-t-[20px] md:rounded-[18px] bg-[var(--bg)] border border-[var(--line)] shadow-2xl overflow-hidden max-h-[88dvh] flex flex-col"
      >
        <div className="px-5 pt-4 pb-3 border-b border-[var(--line)] flex items-start justify-between gap-3">
          <div>
            <h2 className="text-[17px] font-bold text-[var(--fg)] leading-tight">
              {editing ? 'Edit personality' : 'New personality'}
            </h2>
            <p className="text-[12.5px] text-[var(--fg2)] mt-0.5">
              Instructions stay private to you and guide how your AIs respond.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="w-8 h-8 rounded-[8px] flex items-center justify-center text-[var(--fg2)] hover:bg-[var(--fill)] cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form
          onSubmit={async (e) => {
            e.preventDefault();
            const cleanName = name.trim();
            const cleanDesc = desc.trim();
            const cleanInstr = instructions.trim();
            if (!cleanName) {
              setError('Enter a short name for this personality.');
              return;
            }
            if (!cleanInstr) {
              setError('Enter instructions for how the AI should respond.');
              return;
            }
            if (cleanInstr.length > PERSONALITY_INSTRUCTIONS_MAX_CHARS) {
              setError(`Instructions must be at most ${PERSONALITY_INSTRUCTIONS_MAX_CHARS} characters.`);
              return;
            }
            setError(null);
            const ok = await onSave({
              id: editing?.id,
              name: cleanName,
              desc: cleanDesc,
              instructions: cleanInstr,
            });
            if (ok) onClose();
          }}
          className="px-5 py-4 overflow-y-auto hai-scroll space-y-3.5"
        >
          <div>
            <label
              htmlFor="personality-name"
              className="block text-[12px] font-medium text-[var(--fg2)] mb-1"
            >
              Name
            </label>
            <input
              id="personality-name"
              type="text"
              maxLength={PERSONALITY_NAME_MAX_CHARS}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Budget reviewer"
              className="w-full h-10 px-3 rounded-[10px] bg-[var(--fill)] text-[14px] text-[var(--fg)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)]/40"
            />
          </div>

          <div>
            <label
              htmlFor="personality-desc"
              className="block text-[12px] font-medium text-[var(--fg2)] mb-1"
            >
              Short description
            </label>
            <input
              id="personality-desc"
              type="text"
              maxLength={PERSONALITY_DESC_MAX_CHARS}
              value={desc}
              onChange={(e) => setDesc(e.target.value)}
              placeholder="Flags hidden costs and summarises totals clearly"
              className="w-full h-10 px-3 rounded-[10px] bg-[var(--fill)] text-[14px] text-[var(--fg)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)]/40"
            />
          </div>

          <div>
            <div className="flex items-center justify-between mb-1">
              <label
                htmlFor="personality-instructions"
                className="text-[12px] font-medium text-[var(--fg2)]"
              >
                Instructions
              </label>
              <span className="text-[11.5px] text-[var(--fg3)] tabular-nums">
                {instructions.length}/{PERSONALITY_INSTRUCTIONS_MAX_CHARS}
              </span>
            </div>
            <textarea
              id="personality-instructions"
              rows={5}
              maxLength={PERSONALITY_INSTRUCTIONS_MAX_CHARS}
              value={instructions}
              onChange={(e) => setInstructions(e.target.value)}
              placeholder="Describe tone, structure, and guardrails (up to 1,500 characters)..."
              className="w-full p-3 rounded-[10px] bg-[var(--fill)] text-[13.5px] text-[var(--fg)] leading-relaxed focus:outline-none focus:ring-2 focus:ring-[var(--accent)]/40 resize-y"
            />
          </div>

          {error && (
            <p role="alert" className="text-[12.5px] text-[var(--danger)]">
              {error}
            </p>
          )}

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="h-9 px-3.5 rounded-[9px] text-[13.5px] font-medium text-[var(--fg2)] hover:bg-[var(--fill)] cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy}
              className="h-9 px-4 rounded-[9px] bg-[var(--accent)] text-white text-[13.5px] font-semibold hover:opacity-90 disabled:opacity-50 cursor-pointer"
            >
              {busy ? 'Saving…' : editing ? 'Save changes' : 'Create personality'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

/* ============================================================================
 * 2. AI Detail Screen (ai-detail): Edit settings, Messages this week, Delete AI
 * ============================================================================ */

export const AiDetailScreen: React.FC<{
  ai: AIMember;
  userPlan: UserPlan;
  personalities: PersonalityItem[];
  availableKeys: Array<KeyMetaDoc & { id: string }>;
  usage: AiUsageResponse | null;
  usageLoading: boolean;
  saving: boolean;
  onBack: () => void;
  onOpenPrivateChat: (aiId: string) => void;
  onSaveUpdate: (aiId: string, patch: UpdateAiRequest) => Promise<boolean> | boolean;
  onDeleteAi: (aiId: string) => Promise<boolean> | boolean;
  onOpenReplaceKey?: (ai: AIMember) => void;
  onOpenAddKey?: (provider: KeyProvider, onCreated?: (newKeyId: string) => void) => void;
  onUpdateLimits?: (
    aiId: string,
    payload: UpdateAiLimitsRequest
  ) => Promise<{ ok: boolean; code?: string; message?: string }>;
  onOpenPlans?: () => void;
  onUpdateAlwaysApproved?: (
    aiId: string,
    uid: string,
    action: 'add' | 'remove'
  ) => Promise<{ ok: boolean; error?: string }>;
  onUpdateAiPersona?: (aiId: string) => Promise<{ ok: boolean; message?: string }>;
  onOpenPublishToMarket?: (aiId: string) => void;
}> = ({
  ai,
  userPlan,
  personalities,
  availableKeys,
  usage,
  usageLoading,
  saving,
  onBack,
  onOpenPrivateChat,
  onSaveUpdate,
  onDeleteAi,
  onOpenReplaceKey,
  onOpenAddKey,
  onUpdateLimits,
  onOpenPlans,
  onUpdateAlwaysApproved,
  onUpdateAiPersona,
  onOpenPublishToMarket,
}) => {
  const planMaxPerDay =
    userPlan === 'plus' || userPlan === 'team'
      ? PLANS.plus.messagesPerDay
      : PLANS.free.messagesPerDay;
  const canPublishToMarket = userPlan === 'plus' || userPlan === 'team';
  const requiresOwnKey = Boolean(ai.installedFromListingId && !ai.marketplaceOfficial);

  const [name, setName] = useState(ai.name);
  const [role, setRole] = useState(ai.role);
  const [about, setAbout] = useState(ai.about || '');
  const [provider, setProvider] = useState<AiProvider>(ai.provider || 'hai');
  const [model, setModel] = useState(
    (MODEL_ALLOWLIST[ai.provider || 'hai'] as readonly string[]).includes(ai.model)
      ? ai.model
      : MODEL_ALLOWLIST[ai.provider || 'hai'][0]
  );
  const [keyId, setKeyId] = useState<string>(ai.keyId || '');
  const [personalityId, setPersonalityId] = useState<string>(
    ai.personalityId || personalities[0]?.id || 'builtin_planner'
  );
  const [dailyLimit, setDailyLimit] = useState<number>(Math.min(ai.dailyLimit, planMaxPerDay));
  const [limitsDailyInput, setLimitsDailyInput] = useState<string>(String(ai.dailyLimit));
  const [warnAtInput, setWarnAtInput] = useState<string>(
    String(ai.warnAtPercent ?? WARN_AT_PERCENT)
  );
  const [limitsBusy, setLimitsBusy] = useState(false);
  const [limitsSavedMsg, setLimitsSavedMsg] = useState<string | null>(null);
  const [limitsError, setLimitsError] = useState<{ code?: string; message: string } | null>(null);
  const [memoryDefault, setMemoryDefault] = useState<boolean>(ai.memoryDefault ?? true);
  const [defaultTrigger, setDefaultTrigger] = useState<AiTriggerMode>(
    ai.defaultTrigger || 'mention'
  );
  const [whoCanAsk, setWhoCanAsk] = useState<AiWhoCanAsk>(ai.whoCanAsk || 'chats');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [formMsg, setFormMsg] = useState<string | null>(null);
  const [alwaysUidInput, setAlwaysUidInput] = useState('');
  const [alwaysBusy, setAlwaysBusy] = useState(false);
  const [alwaysError, setAlwaysError] = useState<string | null>(null);
  const [updatingPersona, setUpdatingPersona] = useState(false);
  const [personaStatusMsg, setPersonaStatusMsg] = useState<string | null>(null);

  useEffect(() => {
    const prov = ai.provider || 'hai';
    setName(ai.name);
    setRole(ai.role);
    setAbout(ai.about || '');
    setProvider(prov);
    setModel(
      (MODEL_ALLOWLIST[prov] as readonly string[]).includes(ai.model)
        ? ai.model
        : MODEL_ALLOWLIST[prov][0]
    );
    setKeyId(ai.keyId || '');
    setPersonalityId(ai.personalityId || personalities[0]?.id || 'builtin_planner');
    setDailyLimit(Math.min(ai.dailyLimit, planMaxPerDay));
    setLimitsDailyInput(String(ai.dailyLimit));
    setWarnAtInput(String(ai.warnAtPercent ?? WARN_AT_PERCENT));
    setLimitsSavedMsg(null);
    setLimitsError(null);
    setMemoryDefault(ai.memoryDefault ?? true);
    setDefaultTrigger(ai.defaultTrigger || 'mention');
    setWhoCanAsk(ai.whoCanAsk || 'chats');
    setConfirmDelete(false);
    setFormMsg(null);
  }, [ai.id, ai.dailyLimit, ai.warnAtPercent, planMaxPerDay]);

  const providerModels = MODEL_ALLOWLIST[provider];
  const matchingKeys = useMemo(
    () => availableKeys.filter((k) => k.provider === provider && k.status !== 'revoked'),
    [availableKeys, provider]
  );

  const maxBarMessages = useMemo(() => {
    if (!usage || usage.series.length === 0) return 1;
    return Math.max(1, ...usage.series.map((d) => d.messages));
  }, [usage]);

  return (
    <div className="max-w-[920px] mx-auto px-4 md:px-8 py-5 space-y-5">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1.5 text-[13.5px] font-medium text-[var(--fg2)] hover:text-[var(--fg)] cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Back to AIs</span>
        </button>

        <button
          type="button"
          onClick={() => onOpenPrivateChat(ai.id)}
          className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-[9px] bg-[var(--fill)] text-[var(--fg)] text-[13px] font-medium hover:opacity-85 cursor-pointer"
        >
          <MessageSquare className="w-3.5 h-3.5" />
          <span>Open private chat</span>
        </button>
      </div>

      {/* Header Card */}
      <div className="rounded-[14px] bg-[var(--bg)] border border-[var(--line)] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3.5 min-w-0">
          <Avatar
            name={ai.name}
            isAi
            pattern={ai.pattern}
            limitRing={ai.status === 'limit'}
            size="lg"
          />
          <div className="min-w-0">
            <h1 className="text-[20px] font-bold text-[var(--fg)] leading-tight truncate">
              {ai.name}
            </h1>
            <p className="text-[13px] text-[var(--fg2)] truncate">
              {ai.role} · {ai.model} ({ai.provider || 'hai'})
            </p>
            <div className="flex items-center gap-2 mt-1 text-[12px] flex-wrap">
              {ai.status === 'error' ? (
                <>
                  <span className="inline-flex items-center gap-1 text-[var(--danger)] font-medium">
                    <AlertCircle className="w-3.5 h-3.5" />
                    <span>
                      {ai.errorReason ||
                        (ai.provider === 'hai'
                          ? 'Last reply failed — send a message to retry'
                          : 'No key')}
                    </span>
                  </span>
                  {onOpenReplaceKey && ai.provider !== 'hai' && (
                    <button
                      type="button"
                      onClick={() => onOpenReplaceKey(ai)}
                      className="px-2.5 py-0.5 rounded-[7px] bg-[var(--danger)] text-white text-[11.5px] font-semibold hover:opacity-90 cursor-pointer"
                    >
                      Replace key
                    </button>
                  )}
                </>
              ) : ai.status === 'limit' ? (
                <span className="inline-flex items-center gap-1 text-[var(--warn)] font-medium">
                  <Clock className="w-3.5 h-3.5" />
                  <span>Limit reached · resets {ai.resetIn || 'at 00:00 UTC'}</span>
                </span>
              ) : (
                <span className="text-[var(--fg2)]">
                  Active · {ai.usedToday}/{ai.dailyLimit} today · resets {ai.resetIn || 'at 00:00 UTC'}
                </span>
              )}
            </div>
          </div>
        </div>

        <div className="text-left sm:text-right shrink-0">
          <p className="text-[12px] text-[var(--fg2)]">Today’s usage (estimate)</p>
          <p className="text-[17px] font-bold text-[var(--fg)] tabular-nums">
            ${(ai.costEstimateToday ?? 0).toFixed(4)}
          </p>
        </div>
      </div>

      {/* Task 21: Owner-only Marketplace notices (Update available / Removed from marketplace) */}
      {ai.marketplaceUpdateAvailable && (
        <div
          role="status"
          className="rounded-[14px] bg-[var(--accent-soft)] border border-[var(--accent)]/30 px-4 py-3.5 flex items-center justify-between gap-3 flex-wrap"
        >
          <div className="min-w-0">
            <p className="text-[13.5px] font-semibold text-[var(--fg)]">
              Update available · v{ai.marketplaceLatestVersion ?? (ai.pinnedVersion ?? 1) + 1}
            </p>
            <p className="text-[12.5px] text-[var(--fg2)] mt-0.5">
              You are running v{ai.pinnedVersion ?? 1} of this marketplace persona. Updates apply only when you choose.
            </p>
            {personaStatusMsg && (
              <p className="text-[12px] text-[var(--accent)] font-medium mt-1">
                {personaStatusMsg}
              </p>
            )}
          </div>
          {onUpdateAiPersona && (
            <button
              type="button"
              disabled={updatingPersona}
              onClick={async () => {
                setUpdatingPersona(true);
                setPersonaStatusMsg(null);
                try {
                  const res = await onUpdateAiPersona(ai.id);
                  setPersonaStatusMsg(
                    res.ok ? res.message || 'Persona updated.' : res.message || 'Could not update persona.'
                  );
                } finally {
                  setUpdatingPersona(false);
                }
              }}
              className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-[10px] bg-[var(--accent)] text-white text-[13px] font-semibold hover:opacity-90 disabled:opacity-50 cursor-pointer shrink-0"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${updatingPersona ? 'animate-spin' : ''}`} />
              <span>{updatingPersona ? 'Updating…' : 'Update persona'}</span>
            </button>
          )}
        </div>
      )}

      {ai.marketplaceRemovedByAdmin && (
        <div
          role="status"
          className="rounded-[14px] bg-[var(--warn-soft)] border border-[var(--warn)]/30 px-4 py-3 text-[13px] text-[var(--fg)]"
        >
          <span className="font-semibold text-[var(--warn)]">Removed from marketplace</span>
          {' · '}
          <span className="text-[var(--fg2)]">
            This listing was removed by an admin. Your copy continues working normally on your own key and limits.
          </span>
        </div>
      )}

      {ai.installedFromListingId && !ai.marketplaceUpdateAvailable && !ai.marketplaceRemovedByAdmin && (
        <div className="rounded-[12px] bg-[var(--bg)] border border-[var(--line)] px-4 py-2.5 flex items-center justify-between gap-2 text-[12.5px] text-[var(--fg2)]">
          <span className="inline-flex items-center gap-1.5">
            <Store className="w-3.5 h-3.5 text-[var(--fg3)]" />
            <span>
              Installed from Marketplace
              {ai.installedFromCreatorName ? ` · by ${ai.installedFromCreatorName}` : ''}
              {ai.pinnedVersion ? ` · v${ai.pinnedVersion}` : ''}
            </span>
          </span>
          {personaStatusMsg && (
            <span className="text-[var(--accent)] font-medium">{personaStatusMsg}</span>
          )}
        </div>
      )}

      {/* Task 17: Limits and cost (owner-only; wired to POST /api/ais/:id/limits) */}
      <section
        aria-label="Limits and cost"
        className="rounded-[14px] bg-[var(--bg)] border border-[var(--line)] p-4 md:p-5 space-y-4"
      >
        <div className="flex items-start justify-between gap-3 flex-wrap">
          <div>
            <h2 className="text-[14px] font-semibold text-[var(--fg)]">Limits and cost</h2>
            <p className="text-[12.5px] text-[var(--fg2)] mt-0.5">
              Private to you. Resets at midnight in your local time zone ({ai.resetIn || 'at 00:00'}).
            </p>
          </div>
          <div className="text-left sm:text-right shrink-0">
            <p className="text-[11.5px] text-[var(--fg2)]">Used today</p>
            <p className="text-[15px] font-bold text-[var(--fg)] tabular-nums">
              {ai.usedToday} / {ai.dailyLimit} messages
            </p>
          </div>
        </div>

        {/* Daily progress bar */}
        <div className="space-y-1.5">
          <div className="h-2 w-full rounded-full bg-[var(--fill)] overflow-hidden">
            <div
              className={`h-full rounded-full transition-all duration-300 ${
                ai.status === 'error'
                  ? 'bg-[var(--danger)]'
                  : ai.status === 'limit' ||
                      ai.usedToday >= Math.ceil((ai.dailyLimit * (ai.warnAtPercent ?? WARN_AT_PERCENT)) / 100)
                    ? 'bg-[var(--warn)]'
                    : 'bg-[var(--accent)]'
              }`}
              style={{
                width: `${Math.min(100, Math.round((ai.usedToday / Math.max(1, ai.dailyLimit)) * 100))}%`,
              }}
            />
          </div>
          <div className="flex items-center justify-between text-[11.5px] text-[var(--fg2)] tabular-nums flex-wrap gap-2">
            <span>
              Warning notice at {ai.warnAtPercent ?? WARN_AT_PERCENT}% · Plan max {planMaxPerDay}/day ({userPlan})
            </span>
            <span>
              Today’s cost: ${(ai.costEstimateToday ?? 0).toFixed(4)} (estimate)
            </span>
          </div>
        </div>

        {onUpdateLimits && (
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setLimitsError(null);
              setLimitsSavedMsg(null);
              const parsedLimit = Math.floor(Number(limitsDailyInput));
              const parsedWarn = Math.floor(Number(warnAtInput));
              if (!Number.isFinite(parsedLimit) || parsedLimit < 1) {
                setLimitsError({ message: 'Daily limit must be at least 1 message.' });
                return;
              }
              if (
                !Number.isFinite(parsedWarn) ||
                parsedWarn < WARN_AT_PERCENT_MIN ||
                parsedWarn > WARN_AT_PERCENT_MAX
              ) {
                setLimitsError({
                  message: `Warning threshold must be between ${WARN_AT_PERCENT_MIN}% and ${WARN_AT_PERCENT_MAX}%.`,
                });
                return;
              }
              setLimitsBusy(true);
              const res = await onUpdateLimits(ai.id, {
                dailyLimit: parsedLimit,
                warnAtPercent: parsedWarn,
              });
              setLimitsBusy(false);
              if (res.ok) {
                setDailyLimit(Math.min(planMaxPerDay, parsedLimit));
                setLimitsSavedMsg(
                  `Saved: ${parsedLimit} messages/day · warn at ${parsedWarn}%.`
                );
              } else {
                setLimitsError({
                  code: res.code,
                  message: res.message || 'Could not update AI limits.',
                });
              }
            }}
            className="grid grid-cols-1 sm:grid-cols-[1fr_1fr_auto] gap-3 items-end pt-1"
          >
            <div>
              <label
                htmlFor="ai-detail-limits-daily"
                className="block text-[12px] font-medium text-[var(--fg2)] mb-1"
              >
                Daily message limit (max {planMaxPerDay})
              </label>
              <input
                id="ai-detail-limits-daily"
                type="number"
                min={1}
                value={limitsDailyInput}
                onChange={(e) => {
                  setLimitsDailyInput(e.target.value);
                  setLimitsError(null);
                  setLimitsSavedMsg(null);
                }}
                className="w-full h-10 px-3 rounded-[10px] bg-[var(--fill)] text-[14px] text-[var(--fg)] tabular-nums"
              />
            </div>

            <div>
              <label
                htmlFor="ai-detail-limits-warn"
                className="block text-[12px] font-medium text-[var(--fg2)] mb-1"
              >
                Warn me at ({WARN_AT_PERCENT_MIN}–{WARN_AT_PERCENT_MAX}%)
              </label>
              <input
                id="ai-detail-limits-warn"
                type="number"
                min={WARN_AT_PERCENT_MIN}
                max={WARN_AT_PERCENT_MAX}
                value={warnAtInput}
                onChange={(e) => {
                  setWarnAtInput(e.target.value);
                  setLimitsError(null);
                  setLimitsSavedMsg(null);
                }}
                className="w-full h-10 px-3 rounded-[10px] bg-[var(--fill)] text-[14px] text-[var(--fg)] tabular-nums"
              />
            </div>

            <button
              type="submit"
              disabled={limitsBusy}
              className="h-10 px-4 rounded-[10px] bg-[var(--accent)] text-white text-[13px] font-semibold hover:opacity-90 disabled:opacity-50 cursor-pointer shrink-0"
            >
              {limitsBusy ? 'Saving…' : 'Save limits'}
            </button>
          </form>
        )}

        {limitsSavedMsg && (
          <p className="text-[12.5px] text-[var(--accent)] font-medium">{limitsSavedMsg}</p>
        )}
        {limitsError && (
          <div
            role="alert"
            className="flex items-center justify-between gap-3 rounded-[10px] bg-[var(--danger-soft)] px-3 py-2 text-[12.5px] text-[var(--danger)]"
          >
            <span>{limitsError.message}</span>
            {limitsError.code === 'plan_limit' && onOpenPlans && (
              <button
                type="button"
                onClick={onOpenPlans}
                className="font-semibold underline shrink-0 cursor-pointer"
              >
                See plans
              </button>
            )}
          </div>
        )}
      </section>

      {/* Messages this week (GET /api/ais/:id/usage?days=7) */}
      <section className="rounded-[14px] bg-[var(--bg)] border border-[var(--line)] p-4 space-y-3">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-2">
            <BarChart3 className="w-4 h-4 text-[var(--fg2)]" />
            <h2 className="text-[14px] font-semibold text-[var(--fg)]">Messages this week</h2>
          </div>
          {usage && (
            <p className="text-[12px] text-[var(--fg2)] tabular-nums">
              {usage.totals.messages} replies · est. ${usage.totals.costEstimate.toFixed(4)} (estimate)
            </p>
          )}
        </div>

        {usageLoading ? (
          <p className="text-[13px] text-[var(--fg2)] py-6 text-center">Loading 7-day usage…</p>
        ) : usage && usage.series.length > 0 ? (
          <div className="grid grid-cols-7 gap-2 items-end pt-3 h-[132px]">
            {usage.series.map((day) => {
              const heightPct = Math.max(8, Math.round((day.messages / maxBarMessages) * 100));
              return (
                <div
                  key={day.date}
                  className="flex flex-col items-center justify-end gap-1.5 h-full"
                  title={`${day.date}: ${day.messages} messages · est. $${day.costEstimate.toFixed(4)}`}
                >
                  <span className="text-[11px] font-medium text-[var(--fg2)] tabular-nums">
                    {day.messages}
                  </span>
                  <div className="w-full max-w-[36px] flex-1 flex items-end">
                    <div
                      className={`w-full rounded-t-[6px] transition-all ${
                        day.messages > 0 ? 'bg-[var(--accent)]' : 'bg-[var(--fill)]'
                      }`}
                      style={{ height: `${day.messages > 0 ? heightPct : 8}%` }}
                    />
                  </div>
                  <span className="text-[11px] text-[var(--fg3)]">{day.label}</span>
                </div>
              );
            })}
          </div>
        ) : (
          <p className="text-[13px] text-[var(--fg2)] py-4">No usage recorded yet this week.</p>
        )}
      </section>

      {/* Configuration Form */}
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          const ok = await onSaveUpdate(ai.id, {
            name: name.trim(),
            role: role.trim() || 'Assistant',
            about: about.trim(),
            provider,
            model,
            keyId: provider === 'hai' ? null : keyId || null,
            personalityId,
            dailyLimit: Math.min(planMaxPerDay, Math.max(1, Math.floor(dailyLimit))),
            memoryDefault,
            defaultTrigger,
            whoCanAsk,
          });
          if (ok) setFormMsg('Saved AI settings.');
        }}
        className="rounded-[14px] bg-[var(--bg)] border border-[var(--line)] p-4 md:p-5 space-y-4"
      >
        <h2 className="text-[14px] font-semibold text-[var(--fg)]">Profile & behaviour</h2>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
          <div>
            <label className="block text-[12px] font-medium text-[var(--fg2)] mb-1">
              Name (1–{AI_NAME_MAX_CHARS} chars)
            </label>
            <input
              type="text"
              required
              maxLength={AI_NAME_MAX_CHARS}
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full h-10 px-3 rounded-[10px] bg-[var(--fill)] text-[14px] text-[var(--fg)]"
            />
          </div>

          <div>
            <label className="block text-[12px] font-medium text-[var(--fg2)] mb-1">Role</label>
            <input
              type="text"
              maxLength={AI_ROLE_MAX_CHARS}
              value={role}
              onChange={(e) => setRole(e.target.value)}
              className="w-full h-10 px-3 rounded-[10px] bg-[var(--fill)] text-[14px] text-[var(--fg)]"
            />
          </div>
        </div>

        <div>
          <div className="flex items-center justify-between mb-1">
            <label className="text-[12px] font-medium text-[var(--fg2)]">About</label>
            <span className="text-[11px] text-[var(--fg3)] tabular-nums">
              {about.length}/{AI_ABOUT_MAX_CHARS}
            </span>
          </div>
          <textarea
            rows={2}
            maxLength={AI_ABOUT_MAX_CHARS}
            value={about}
            onChange={(e) => setAbout(e.target.value)}
            placeholder="Short note shown to people in shared chats"
            className="w-full p-3 rounded-[10px] bg-[var(--fill)] text-[13.5px] text-[var(--fg)] resize-none"
          />
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
          <div>
            <label className="block text-[12px] font-medium text-[var(--fg2)] mb-1">Provider</label>
            <select
              value={provider}
              onChange={(e) => {
                const nextProv = e.target.value as AiProvider;
                setProvider(nextProv);
                setModel(MODEL_ALLOWLIST[nextProv][0]);
                setKeyId('');
              }}
              className="w-full h-10 px-3 rounded-[10px] bg-[var(--fill)] text-[13.5px] text-[var(--fg)]"
            >
              {(Object.keys(MODEL_ALLOWLIST) as AiProvider[])
                .filter((prov) => !(requiresOwnKey && prov === 'hai'))
                .map((prov) => (
                  <option key={prov} value={prov}>
                    {PROVIDER_LABELS[prov]}
                  </option>
                ))}
            </select>
            {requiresOwnKey && (
              <p className="text-[11.5px] text-[var(--fg3)] mt-1">
                Community marketplace personas run on your own provider key.
              </p>
            )}
          </div>

          <div>
            <label className="block text-[12px] font-medium text-[var(--fg2)] mb-1">Model</label>
            <select
              value={model}
              onChange={(e) => setModel(e.target.value)}
              className="w-full h-10 px-3 rounded-[10px] bg-[var(--fill)] text-[13.5px] text-[var(--fg)]"
            >
              {providerModels.map((m, idx) => (
                <option key={m} value={m}>
                  {m} {idx === 0 ? '(faster / lower cost)' : '(stronger)'}
                </option>
              ))}
            </select>
            <p className="text-[11.5px] text-[var(--fg3)] mt-1">
              {formatEstimatedPricingHint(model)}
            </p>
          </div>
        </div>

        {provider !== 'hai' && (
          <div>
            <div className="flex items-center justify-between gap-2 mb-1">
              <label className="text-[12px] font-medium text-[var(--fg2)]">
                Provider key ({provider})
              </label>
              <div className="flex items-center gap-2">
                {onOpenAddKey && (
                  <button
                    type="button"
                    onClick={() =>
                      onOpenAddKey(provider as KeyProvider, (newId) => setKeyId(newId))
                    }
                    className="text-[12px] font-medium text-[var(--accent)] hover:underline cursor-pointer"
                  >
                    + Add key
                  </button>
                )}
                {onOpenReplaceKey && (keyId || ai.keyId) && (
                  <button
                    type="button"
                    onClick={() => onOpenReplaceKey({ ...ai, provider, keyId: keyId || ai.keyId })}
                    className="text-[12px] font-medium text-[var(--fg2)] hover:text-[var(--fg)] underline cursor-pointer"
                  >
                    Replace key
                  </button>
                )}
              </div>
            </div>
            <select
              value={keyId}
              onChange={(e) => setKeyId(e.target.value)}
              className="w-full h-10 px-3 rounded-[10px] bg-[var(--fill)] text-[13.5px] text-[var(--fg)]"
            >
              <option value="">No key linked yet</option>
              {matchingKeys.map((k) => (
                <option key={k.id} value={k.id}>
                  {k.provider} ••••{k.last4} ({k.status})
                </option>
              ))}
            </select>
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
          <div>
            <label className="block text-[12px] font-medium text-[var(--fg2)] mb-1">
              Personality
            </label>
            <select
              value={personalityId}
              onChange={(e) => setPersonalityId(e.target.value)}
              className="w-full h-10 px-3 rounded-[10px] bg-[var(--fill)] text-[13.5px] text-[var(--fg)]"
            >
              {personalities.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} {p.builtin ? '(Built-in)' : '(Custom)'}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[12px] font-medium text-[var(--fg2)] mb-1">
              Default trigger
            </label>
            <select
              value={defaultTrigger}
              onChange={(e) => setDefaultTrigger(e.target.value as AiTriggerMode)}
              className="w-full h-10 px-3 rounded-[10px] bg-[var(--fill)] text-[13.5px] text-[var(--fg)]"
            >
              <option value="mention">Only when @mentioned</option>
              <option value="ask">Ask me for approval</option>
              <option value="always">Reply freely in room</option>
            </select>
          </div>

          <div>
            <label className="block text-[12px] font-medium text-[var(--fg2)] mb-1">
              Who can ask it
            </label>
            <select
              value={whoCanAsk}
              onChange={(e) => setWhoCanAsk(e.target.value as AiWhoCanAsk)}
              className="w-full h-10 px-3 rounded-[10px] bg-[var(--fill)] text-[13.5px] text-[var(--fg)]"
            >
              <option value="me">Only me</option>
              <option value="chats">Members of my chats</option>
              <option value="market">
                Anyone, via the marketplace · Others can copy its persona and use their own key. Requires Plus.
              </option>
            </select>
          </div>
        </div>

        {whoCanAsk === 'market' && !ai.installedFromListingId && (
          <div className="rounded-[10px] bg-[var(--fill)]/70 px-3.5 py-2.5 flex items-center justify-between gap-3 flex-wrap">
            <p className="text-[12.5px] text-[var(--fg2)] leading-snug">
              {canPublishToMarket
                ? 'Others can copy this persona and run it on their own key. Your key is never used.'
                : 'Publishing a persona to the Marketplace requires Plus.'}
            </p>
            {canPublishToMarket && onOpenPublishToMarket ? (
              <button
                type="button"
                onClick={() => onOpenPublishToMarket(ai.id)}
                className="inline-flex items-center gap-1.5 h-8 px-3 rounded-[8px] bg-[var(--accent)] text-white text-[12.5px] font-semibold hover:opacity-90 cursor-pointer shrink-0"
              >
                <Store className="w-3.5 h-3.5" />
                <span>{ai.marketListingId ? 'Publish update' : 'Publish to Marketplace'}</span>
              </button>
            ) : !canPublishToMarket && onOpenPlans ? (
              <button
                type="button"
                onClick={onOpenPlans}
                className="h-8 px-3 rounded-[8px] bg-[var(--accent)] text-white text-[12.5px] font-semibold hover:opacity-90 cursor-pointer shrink-0"
              >
                See plans
              </button>
            ) : null}
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5 items-center">
          <div>
            <label className="block text-[12px] font-medium text-[var(--fg2)] mb-1">
              Daily limit (max {planMaxPerDay} on {userPlan} plan)
            </label>
            <input
              type="number"
              min={1}
              max={planMaxPerDay}
              value={dailyLimit}
              onChange={(e) =>
                setDailyLimit(
                  Math.min(planMaxPerDay, Math.max(1, Number(e.target.value) || 1))
                )
              }
              className="w-full h-10 px-3 rounded-[10px] bg-[var(--fill)] text-[14px] text-[var(--fg)] tabular-nums"
            />
          </div>

          <label className="flex items-center justify-between gap-3 rounded-[10px] bg-[var(--fill)]/70 px-3.5 py-2.5 cursor-pointer mt-4 md:mt-5">
            <div>
              <span className="block text-[13.5px] font-medium text-[var(--fg)]">
                Remember facts by default
              </span>
              <span className="block text-[11.5px] text-[var(--fg2)]">
                Hidden text is always excluded
              </span>
            </div>
            <input
              type="checkbox"
              checked={memoryDefault}
              onChange={(e) => setMemoryDefault(e.target.checked)}
              className="w-4 h-4 accent-[var(--accent)]"
            />
          </label>
        </div>

        {formMsg && <p className="text-[12.5px] text-[var(--accent)] font-medium">{formMsg}</p>}

        <div className="flex items-center justify-between gap-3 pt-2 border-t border-[var(--line)] flex-wrap">
          {!confirmDelete ? (
            <button
              type="button"
              onClick={() => setConfirmDelete(true)}
              className="inline-flex items-center gap-1.5 text-[13px] font-medium text-[var(--danger)] hover:underline cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Delete AI</span>
            </button>
          ) : (
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-[12.5px] text-[var(--danger)] font-medium">
                Removes AI from all chats & clears memories. Keep old messages?
              </span>
              <button
                type="button"
                disabled={saving}
                onClick={async () => {
                  const ok = await onDeleteAi(ai.id);
                  if (ok) onBack();
                }}
                className="h-8 px-3 rounded-[8px] bg-[var(--danger)] text-white text-[12.5px] font-semibold cursor-pointer disabled:opacity-50"
              >
                Confirm delete
              </button>
              <button
                type="button"
                onClick={() => setConfirmDelete(false)}
                className="h-8 px-2.5 rounded-[8px] bg-[var(--fill)] text-[12.5px] text-[var(--fg2)] cursor-pointer"
              >
                Cancel
              </button>
            </div>
          )}

          <button
            type="submit"
            disabled={saving}
            className="h-9 px-4 rounded-[9px] bg-[var(--accent)] text-white text-[13.5px] font-semibold hover:opacity-90 disabled:opacity-50 cursor-pointer"
          >
            {saving ? 'Saving…' : 'Save changes'}
          </button>
        </div>
      </form>

      {/* Task 13: Always approved list (ai_private.alwaysApprovedUids) */}
      <section
        aria-label="Always approved people"
        className="rounded-[14px] bg-[var(--bg)] border border-[var(--line)] p-4 md:p-5 space-y-3"
      >
        <div>
          <h2 className="text-[14px] font-semibold text-[var(--fg)]">Always approved</h2>
          <p className="text-[12.5px] text-[var(--fg2)] mt-0.5">
            People listed here can get replies from {ai.name} straight away in any chat where
            approval policy is set to “unapproved people”.
          </p>
        </div>

        {(ai.alwaysApprovedUids && ai.alwaysApprovedUids.length > 0) ? (
          <ul className="divide-y divide-[var(--line)]/70 rounded-[10px] border border-[var(--line)] overflow-hidden">
            {ai.alwaysApprovedUids.map((uid) => (
              <li
                key={uid}
                className="px-3.5 py-2.5 flex items-center justify-between gap-2 bg-[var(--bg)]"
              >
                <span className="text-[13px] font-mono text-[var(--fg)] truncate">{uid}</span>
                {onUpdateAlwaysApproved && (
                  <button
                    type="button"
                    disabled={alwaysBusy}
                    onClick={async () => {
                      setAlwaysBusy(true);
                      setAlwaysError(null);
                      const res = await onUpdateAlwaysApproved(ai.id, uid, 'remove');
                      if (!res.ok) setAlwaysError(res.error || 'Could not remove user.');
                      setAlwaysBusy(false);
                    }}
                    className="h-7 px-2.5 rounded-[7px] text-[12px] font-medium text-[var(--danger)] hover:bg-[var(--danger-soft)] disabled:opacity-50 cursor-pointer shrink-0"
                  >
                    Remove
                  </button>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-[12.5px] text-[var(--fg3)]">
            No one is always approved yet. You can also approve someone for a single chat from an
            approval card.
          </p>
        )}

        {onUpdateAlwaysApproved && (
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const cleanUid = alwaysUidInput.trim();
              if (!cleanUid) {
                setAlwaysError('Enter a member user ID to add.');
                return;
              }
              setAlwaysBusy(true);
              setAlwaysError(null);
              const res = await onUpdateAlwaysApproved(ai.id, cleanUid, 'add');
              if (res.ok) {
                setAlwaysUidInput('');
              } else {
                setAlwaysError(res.error || 'Could not add user.');
              }
              setAlwaysBusy(false);
            }}
            className="flex items-center gap-2 flex-wrap"
          >
            <input
              type="text"
              value={alwaysUidInput}
              onChange={(e) => setAlwaysUidInput(e.target.value)}
              placeholder="Enter member UID (e.g. uid_maya)"
              aria-label="Member UID to always approve"
              className="flex-1 min-w-[200px] h-9 px-3 rounded-[9px] bg-[var(--fill)] text-[13px] text-[var(--fg)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)]/40"
            />
            <button
              type="submit"
              disabled={alwaysBusy || !alwaysUidInput.trim()}
              className="h-9 px-3.5 rounded-[9px] bg-[var(--fill)] text-[var(--fg)] text-[13px] font-semibold hover:opacity-85 disabled:opacity-50 cursor-pointer"
            >
              {alwaysBusy ? 'Updating…' : 'Add person'}
            </button>
          </form>
        )}

        {alwaysError && (
          <p role="alert" className="text-[12.5px] text-[var(--danger)]">
            {alwaysError}
          </p>
        )}
      </section>
    </div>
  );
};

/* ============================================================================
 * 3. Personalities Screen (ai-personalities)
 * ============================================================================ */

export const AiPersonalitiesScreen: React.FC<{
  personalities: PersonalityItem[];
  busy: boolean;
  onBack: () => void;
  onOpenNewPersonality: () => void;
  onEditPersonality: (item: PersonalityItem) => void;
  onDeletePersonality: (id: string) => void;
}> = ({
  personalities,
  busy,
  onBack,
  onOpenNewPersonality,
  onEditPersonality,
  onDeletePersonality,
}) => {
  const builtins = personalities.filter((p) => p.builtin);
  const customs = personalities.filter((p) => !p.builtin);

  return (
    <div className="max-w-[920px] mx-auto px-4 md:px-8 py-5 space-y-5">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div className="space-y-1">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1.5 text-[13px] font-medium text-[var(--fg2)] hover:text-[var(--fg)] cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Back to AIs</span>
          </button>
          <h1 className="text-[22px] font-bold tracking-tight text-[var(--fg)]">Personalities</h1>
          <p className="text-[13.5px] text-[var(--fg2)]">
            Built-in response styles and your own custom instructions (up to 1,500 chars).
          </p>
        </div>

        <button
          type="button"
          onClick={onOpenNewPersonality}
          className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-[10px] bg-[var(--ink)] text-[var(--ink-fg)] text-[13px] font-semibold hover:opacity-90 cursor-pointer shrink-0"
        >
          <Plus className="w-4 h-4" />
          <span>New personality</span>
        </button>
      </div>

      {/* Built-in Personalities */}
      <section className="space-y-2.5">
        <h2 className="text-[12px] font-semibold text-[var(--fg2)]">
          Built-in · {builtins.length}
        </h2>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {builtins.map((p) => (
            <div
              key={p.id}
              className="rounded-[14px] bg-[var(--bg)] border border-[var(--line)] p-4 flex flex-col justify-between gap-2.5"
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[15px] font-semibold text-[var(--fg)]">{p.name}</p>
                  <span className="text-[12px] text-[var(--fg2)] tabular-nums shrink-0">
                    Used by {p.usedByCount} {p.usedByCount === 1 ? 'AI' : 'AIs'}
                  </span>
                </div>
                <p className="text-[13px] text-[var(--fg2)] mt-1">{p.desc}</p>
              </div>
              <p className="text-[12px] text-[var(--fg3)] line-clamp-2 border-t border-[var(--line)]/70 pt-2">
                {p.instructions}
              </p>
            </div>
          ))}
        </div>
      </section>

      {/* Custom Personalities */}
      <section className="space-y-2.5">
        <h2 className="text-[12px] font-semibold text-[var(--fg2)]">
          Your custom personalities · {customs.length}
        </h2>
        {customs.length === 0 ? (
          <div className="rounded-[14px] bg-[var(--bg)] border border-[var(--line)] p-6 text-center space-y-2">
            <p className="text-[14.5px] font-semibold text-[var(--fg)]">No custom personalities yet</p>
            <p className="text-[13px] text-[var(--fg2)]">
              Create reusable private instructions tailored to your household or team.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {customs.map((p) => (
              <div
                key={p.id}
                className="rounded-[14px] bg-[var(--bg)] border border-[var(--line)] p-4 flex flex-col justify-between gap-3"
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-[15px] font-semibold text-[var(--fg)]">{p.name}</p>
                    <span className="text-[12px] text-[var(--fg2)] tabular-nums shrink-0">
                      Used by {p.usedByCount} {p.usedByCount === 1 ? 'AI' : 'AIs'}
                    </span>
                  </div>
                  {p.desc && <p className="text-[13px] text-[var(--fg2)] mt-1">{p.desc}</p>}
                  <p className="text-[12px] text-[var(--fg3)] mt-2 line-clamp-3">
                    {p.instructions}
                  </p>
                </div>

                <div className="flex items-center justify-between gap-2 pt-2 border-t border-[var(--line)]/70">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => onEditPersonality(p)}
                    className="inline-flex items-center gap-1 text-[12.5px] font-medium text-[var(--fg2)] hover:text-[var(--fg)] cursor-pointer"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                    <span>Edit</span>
                  </button>
                  <button
                    type="button"
                    disabled={busy || p.usedByCount > 0}
                    title={
                      p.usedByCount > 0
                        ? 'Switch AIs off this personality before deleting'
                        : 'Delete personality'
                    }
                    onClick={() => onDeletePersonality(p.id)}
                    className="inline-flex items-center gap-1 text-[12.5px] font-medium text-[var(--danger)] disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>{p.usedByCount > 0 ? 'In use' : 'Delete'}</span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
};

/* ============================================================================
 * 4. Plans Screen (ai-plans)
 * ============================================================================ */

export const AiPlansScreen: React.FC<{
  planStatus: PlanStatusResponse;
  onBack: () => void;
}> = ({ planStatus, onBack }) => {
  const { plan, limits, usage } = planStatus;
  const planTitle = plan === 'plus' ? 'Plus' : plan === 'team' ? 'Team' : 'Free';

  return (
    <div className="max-w-[920px] mx-auto px-4 md:px-8 py-5 space-y-5">
      <div className="space-y-1">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1.5 text-[13px] font-medium text-[var(--fg2)] hover:text-[var(--fg)] cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Back to AIs</span>
        </button>
        <h1 className="text-[22px] font-bold tracking-tight text-[var(--fg)]">Plans</h1>
        <p className="text-[13.5px] text-[var(--fg2)]">
          Your current AI quotas and usage. Billing upgrades are not enabled yet.
        </p>
      </div>

      {/* Current plan summary */}
      <section className="rounded-[14px] bg-[var(--bg)] border border-[var(--line)] p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-[var(--accent)]" />
            <h2 className="text-[16px] font-bold text-[var(--fg)]">Current plan: {planTitle}</h2>
          </div>
          <p className="text-[13px] text-[var(--fg2)]">
            Up to {limits.ais} active AIs · up to {limits.messagesPerDay} messages/day per AI
          </p>
        </div>
        <div className="flex items-center gap-5 text-[13px] tabular-nums">
          <div>
            <span className="block text-[11.5px] text-[var(--fg3)]">Active AIs</span>
            <span className="font-semibold text-[var(--fg)]">
              {usage.aisUsed} / {usage.aisLimit}
            </span>
          </div>
          <div>
            <span className="block text-[11.5px] text-[var(--fg3)]">Messages today</span>
            <span className="font-semibold text-[var(--fg)]">
              {usage.messagesToday} / {usage.messagesLimit}
            </span>
          </div>
          <div>
            <span className="block text-[11.5px] text-[var(--fg3)]">Today (estimate)</span>
            <span className="font-semibold text-[var(--fg)]">
              ${usage.costEstimateToday.toFixed(4)}
            </span>
          </div>
        </div>
      </section>

      {/* Plan comparison cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {[
          {
            id: 'free' as const,
            name: 'Free',
            price: '$0',
            cadence: 'forever',
            features: [
              `Up to ${PLANS.free.ais} personal AIs`,
              `Up to ${PLANS.free.messagesPerDay} messages/day per AI`,
              'Built-in & custom personalities',
              'HAI platform Gemini or BYO keys',
            ],
            comingLater: false,
          },
          {
            id: 'plus' as const,
            name: 'Plus',
            price: '€8',
            cadence: '/ month',
            features: [
              `Up to ${PLANS.plus.ais} personal AIs`,
              `Up to ${PLANS.plus.messagesPerDay} messages/day per AI`,
              'Bring-your-own keys for all providers',
              'Higher daily usage limits',
            ],
            comingLater: false,
          },
          {
            id: 'team' as const,
            name: 'Team',
            price: 'Coming later',
            cadence: '',
            features: [
              'Shared workspace governance',
              'Centralised audit exports',
              'Org-wide spend controls',
              'Coming later',
            ],
            comingLater: true,
          },
        ].map((tier) => {
          const isCurrent = plan === tier.id;
          return (
            <div
              key={tier.id}
              className={`rounded-[14px] bg-[var(--bg)] border p-5 flex flex-col justify-between gap-4 ${
                isCurrent ? 'border-[var(--accent)]' : 'border-[var(--line)]'
              }`}
            >
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-[17px] font-bold text-[var(--fg)]">{tier.name}</h3>
                  {isCurrent && (
                    <span className="text-[11.5px] font-semibold text-[var(--accent)]">
                      Current
                    </span>
                  )}
                  {tier.comingLater && (
                    <span className="text-[11.5px] font-medium text-[var(--fg3)]">
                      Coming later
                    </span>
                  )}
                </div>

                <p className="text-[22px] font-bold text-[var(--fg)] tabular-nums">
                  {tier.price}{' '}
                  {tier.cadence && (
                    <span className="text-[13px] font-normal text-[var(--fg2)]">
                      {tier.cadence}
                    </span>
                  )}
                </p>

                <ul className="space-y-2 text-[13px] text-[var(--fg2)]">
                  {tier.features.map((f) => (
                    <li key={f} className="flex items-start gap-2">
                      <Check className="w-3.5 h-3.5 text-[var(--fg3)] mt-0.5 shrink-0" />
                      <span>{f}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <button
                type="button"
                disabled
                className="w-full h-9 rounded-[9px] border border-[var(--line)] bg-[var(--fill)] text-[var(--fg2)] text-[13px] font-medium cursor-not-allowed"
              >
                {isCurrent
                  ? 'Current plan'
                  : `Switch to ${tier.name} — Coming later`}
              </button>
            </div>
          );
        })}
      </div>

      {/* Payment method & Billing history */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="rounded-[14px] bg-[var(--bg)] border border-[var(--line)] p-4 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <CreditCard className="w-4 h-4 text-[var(--fg2)]" />
            <div>
              <p className="text-[14px] font-semibold text-[var(--fg)]">Payment method</p>
              <p className="text-[12.5px] text-[var(--fg2)]">Coming later</p>
            </div>
          </div>
          <span className="text-[12px] text-[var(--fg3)]">Coming later</span>
        </div>

        <div className="rounded-[14px] bg-[var(--bg)] border border-[var(--line)] p-4 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <Receipt className="w-4 h-4 text-[var(--fg2)]" />
            <div>
              <p className="text-[14px] font-semibold text-[var(--fg)]">Billing history</p>
              <p className="text-[12.5px] text-[var(--fg2)]">Coming later</p>
            </div>
          </div>
          <span className="text-[12px] text-[var(--fg3)]">Coming later</span>
        </div>
      </div>
    </div>
  );
};
