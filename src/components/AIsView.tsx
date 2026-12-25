import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  Check,
  ChevronRight,
  Clock,
  KeyRound,
  MessageSquare,
  Plus,
  SlidersHorizontal,
  Sparkles,
  Store,
  Swords,
  Wallet,
} from 'lucide-react';
import { PLANS } from '../config';
import type {
  AIMember,
  AiUsageResponse,
  ApprovalRequest,
  KeyMetaDoc,
  KeyProvider,
  MarketInstallResponse,
  MarketplaceListingItem,
  PersonalityItem,
  PlanStatusResponse,
  UpdateAiLimitsRequest,
  UpdateAiRequest,
  UsageSummaryResponse,
  UserPlan,
} from '../types';
import { formatUsagePercent } from '../utils/haiLogic';
import { Avatar } from './Avatar';
import {
  AiDetailScreen,
  AiPersonalitiesScreen,
  AiPlansScreen,
  NewPersonalitySheet,
} from './AiTask9Sheets';
import { AiKeysScreen } from './AiKeysSheets';
import { AiArenaScreen } from './AiArenaScreen';
import { AiMarketplaceScreen } from './AiMarketplaceScreen';

type AiSubScreen = 'home' | 'detail' | 'personalities' | 'plans' | 'keys' | 'arena' | 'market';

interface AIsViewProps {
  ais: AIMember[];
  approvals: ApprovalRequest[];
  userPlan: UserPlan;
  planStatus: PlanStatusResponse;
  personalities: PersonalityItem[];
  availableKeys: Array<KeyMetaDoc & { id: string }>;
  aiBusy?: boolean;
  monthlySpend: number;
  monthlyCap: number;
  onApproveRequest: (id: string, always?: boolean) => void;
  onDismissRequest: (id: string) => void;
  onJumpToApprovalChat: (req: ApprovalRequest) => void;
  onOpenRaiseLimit: (ai: AIMember) => void;
  onOpenFixKey: (ai: AIMember) => void;
  onOpenCreateAi: () => void;
  onUpdateMonthlyCap: (newCap: number) => void;
  onOpenAiChat: (aiId: string) => void;
  onUpdateAi: (aiId: string, patch: UpdateAiRequest) => Promise<boolean> | boolean;
  onDeleteAi: (aiId: string) => Promise<boolean> | boolean;
  onLoadAiUsage: (aiId: string, days?: number) => Promise<AiUsageResponse | null>;
  onSavePersonality: (payload: {
    id?: string;
    name: string;
    desc: string;
    instructions: string;
  }) => Promise<boolean> | boolean;
  onDeletePersonality: (id: string) => Promise<void> | void;
  onOpenAddKey: (defaultProvider?: KeyProvider, onCreated?: (newKeyId: string) => void) => void;
  onReplaceKey: (keyId: string, apiKey: string) => Promise<{ ok: boolean; error?: string }>;
  onRemoveKey: (keyId: string) => Promise<{ ok: boolean; error?: string }>;
  onUpdateAlwaysApproved?: (
    aiId: string,
    uid: string,
    action: 'add' | 'remove'
  ) => Promise<{ ok: boolean; error?: string }>;
  onUpdateAiLimits?: (
    aiId: string,
    payload: UpdateAiLimitsRequest
  ) => Promise<{ ok: boolean; code?: string; message?: string }>;
  usageSummary?: UsageSummaryResponse | null;
  isLiveMode?: boolean;
  onInstalledFromMarket?: (result: MarketInstallResponse) => void;
  onSampleInstallListing?: (listing: MarketplaceListingItem) => {
    id: string;
    name: string;
    provider: string;
    model: string;
    needsKeySetup: boolean;
  };
  onUpdateAiPersona?: (aiId: string) => Promise<{ ok: boolean; message?: string }>;
  initialSelectedAiId?: string | null;
  onClearInitialSelectedAi?: () => void;
  initialSubScreen?: AiSubScreen | null;
  onClearInitialSubScreen?: () => void;
  onReportListing?: (listing: MarketplaceListingItem) => void;
}

export const AIsView: React.FC<AIsViewProps> = React.memo(({
  ais,
  approvals,
  userPlan,
  planStatus,
  personalities,
  availableKeys,
  aiBusy = false,
  monthlySpend,
  monthlyCap,
  onApproveRequest,
  onDismissRequest,
  onJumpToApprovalChat,
  onOpenRaiseLimit,
  onOpenFixKey,
  onOpenCreateAi,
  onUpdateMonthlyCap,
  onOpenAiChat,
  onUpdateAi,
  onDeleteAi,
  onLoadAiUsage,
  onSavePersonality,
  onDeletePersonality,
  onOpenAddKey,
  onReplaceKey,
  onRemoveKey,
  onUpdateAlwaysApproved,
  onUpdateAiLimits,
  usageSummary = null,
  isLiveMode = false,
  onInstalledFromMarket,
  onSampleInstallListing,
  onUpdateAiPersona,
  initialSelectedAiId,
  onClearInitialSelectedAi,
  initialSubScreen,
  onClearInitialSubScreen,
  onReportListing,
}) => {
  const [subScreen, setSubScreen] = useState<AiSubScreen>('home');
  const [selectedAiId, setSelectedAiId] = useState<string | null>(null);
  const [usageByAiId, setUsageByAiId] = useState<Record<string, AiUsageResponse | null>>({});
  const [usageLoading, setUsageLoading] = useState(false);

  useEffect(() => {
    if (!initialSelectedAiId) return;
    setSelectedAiId(initialSelectedAiId);
    setSubScreen('detail');
    onClearInitialSelectedAi?.();
  }, [initialSelectedAiId, onClearInitialSelectedAi]);

  useEffect(() => {
    if (!initialSubScreen) return;
    setSubScreen(initialSubScreen);
    onClearInitialSubScreen?.();
  }, [initialSubScreen, onClearInitialSubScreen]);

  const [newPersonalityOpen, setNewPersonalityOpen] = useState(false);
  const [editingPersonality, setEditingPersonality] = useState<PersonalityItem | null>(null);

  const [editingCap, setEditingCap] = useState(false);
  const [capInput, setCapInput] = useState(String(monthlyCap));
  const [initialPublishAiId, setInitialPublishAiId] = useState<string | null>(null);

  const myAis = ais.filter((a) => a.isMine);
  const selectedAi = selectedAiId ? myAis.find((a) => a.id === selectedAiId) ?? null : null;
  const rejectedCount = myAis.filter(
    (a) => a.status === 'error' && a.provider !== 'hai'
  ).length;
  const spendPct = formatUsagePercent(monthlySpend, monthlyCap);
  const planLimits = userPlan === 'plus' || userPlan === 'team' ? PLANS.plus : PLANS.free;
  const planLabel = userPlan === 'plus' ? 'Plus' : userPlan === 'team' ? 'Team' : 'Free';

  useEffect(() => {
    if (subScreen !== 'detail' || !selectedAiId) return;
    let active = true;
    setUsageLoading(true);
    void onLoadAiUsage(selectedAiId, 7).then((res) => {
      if (!active) return;
      setUsageByAiId((prev) => ({ ...prev, [selectedAiId]: res }));
      setUsageLoading(false);
    });
    return () => {
      active = false;
    };
  }, [subScreen, selectedAiId, onLoadAiUsage]);

  if (subScreen === 'detail' && selectedAi) {
    return (
      <main
        aria-label={`${selectedAi.name} AI settings and usage`}
        className="flex-1 h-full overflow-y-auto hai-scroll bg-[var(--surface)] pb-20 md:pb-8"
      >
        <AiDetailScreen
          ai={selectedAi}
          userPlan={userPlan}
          personalities={personalities}
          availableKeys={availableKeys}
          usage={usageByAiId[selectedAi.id] ?? null}
          usageLoading={usageLoading}
          saving={aiBusy}
          onBack={() => {
            setSubScreen('home');
            setSelectedAiId(null);
          }}
          onOpenPrivateChat={onOpenAiChat}
          onSaveUpdate={onUpdateAi}
          onDeleteAi={onDeleteAi}
          onOpenReplaceKey={onOpenFixKey}
          onOpenAddKey={(prov, onCreated) => onOpenAddKey(prov, onCreated)}
          onUpdateLimits={onUpdateAiLimits}
          onOpenPlans={() => setSubScreen('plans')}
          onUpdateAlwaysApproved={onUpdateAlwaysApproved}
          onUpdateAiPersona={onUpdateAiPersona}
          onOpenPublishToMarket={(aiId) => {
            setInitialPublishAiId(aiId);
            setSubScreen('market');
          }}
        />
      </main>
    );
  }

  if (subScreen === 'keys') {
    return (
      <main
        aria-label="Provider keys"
        className="flex-1 h-full overflow-y-auto hai-scroll bg-[var(--surface)] pb-20 md:pb-8"
      >
        <AiKeysScreen
          keys={availableKeys}
          ais={myAis}
          busy={aiBusy}
          onBack={() => setSubScreen('home')}
          onOpenAddKey={(prov) => onOpenAddKey(prov)}
          onReplaceKey={onReplaceKey}
          onRemoveKey={onRemoveKey}
        />
      </main>
    );
  }

  if (subScreen === 'arena') {
    return (
      <main
        aria-label="AI Arena leaderboard and practice"
        className="flex-1 h-full overflow-y-auto hai-scroll bg-[var(--surface)] pb-20 md:pb-8"
      >
        <AiArenaScreen
          myAis={myAis}
          onBack={() => setSubScreen('home')}
          onOpenCreateAi={onOpenCreateAi}
          onOpenPlans={() => setSubScreen('plans')}
        />
      </main>
    );
  }

  if (subScreen === 'market') {
    return (
      <main
        aria-label="AI Marketplace"
        className="flex-1 h-full overflow-y-auto hai-scroll bg-[var(--surface)] pb-20 md:pb-8"
      >
        <AiMarketplaceScreen
          isLiveMode={isLiveMode}
          myAis={myAis}
          userPlan={userPlan}
          availableKeys={availableKeys}
          onBack={() => setSubScreen('home')}
          onOpenPlans={() => setSubScreen('plans')}
          onOpenAiChat={onOpenAiChat}
          onOpenAddKey={onOpenAddKey}
          onUpdateAi={onUpdateAi}
          onInstalledFromMarket={onInstalledFromMarket}
          onSampleInstallListing={onSampleInstallListing}
          initialPublishAiId={initialPublishAiId}
          onClearInitialPublishAiId={() => setInitialPublishAiId(null)}
          onReportListing={onReportListing}
        />
      </main>
    );
  }

  if (subScreen === 'personalities') {
    return (
      <main
        aria-label="AI personalities"
        className="flex-1 h-full overflow-y-auto hai-scroll bg-[var(--surface)] pb-20 md:pb-8"
      >
        <AiPersonalitiesScreen
          personalities={personalities}
          busy={aiBusy}
          onBack={() => setSubScreen('home')}
          onOpenNewPersonality={() => {
            setEditingPersonality(null);
            setNewPersonalityOpen(true);
          }}
          onEditPersonality={(item) => {
            setEditingPersonality(item);
            setNewPersonalityOpen(true);
          }}
          onDeletePersonality={onDeletePersonality}
        />

        <NewPersonalitySheet
          open={newPersonalityOpen}
          editing={editingPersonality}
          busy={aiBusy}
          onClose={() => {
            setNewPersonalityOpen(false);
            setEditingPersonality(null);
          }}
          onSave={onSavePersonality}
        />
      </main>
    );
  }

  if (subScreen === 'plans') {
    return (
      <main
        aria-label="HAI plans and quotas"
        className="flex-1 h-full overflow-y-auto hai-scroll bg-[var(--surface)] pb-20 md:pb-8"
      >
        <AiPlansScreen planStatus={planStatus} onBack={() => setSubScreen('home')} />
      </main>
    );
  }

  return (
    <main
      aria-label="AIs management and approvals"
      className="flex-1 h-full overflow-y-auto hai-scroll bg-[var(--surface)] pb-20 md:pb-8"
    >
      <div className="max-w-[920px] mx-auto px-4 md:px-8 py-5 space-y-6">
        {/* Header */}
        <header className="flex items-center justify-between gap-4">
          <div>
            <h1 className="text-[24px] font-bold tracking-tight text-[var(--fg)] leading-tight">
              AIs
            </h1>
            <p className="text-[13.5px] text-[var(--fg2)] mt-0.5">
              Approvals, private daily limits, and the AIs that speak under your name.
            </p>
          </div>
          <button
            type="button"
            onClick={onOpenCreateAi}
            className="inline-flex items-center gap-1.5 h-10 px-4 rounded-[10px] bg-[var(--ink)] text-[var(--ink-fg)] text-[13.5px] font-semibold hover:opacity-90 transition-opacity shrink-0 cursor-pointer"
          >
            <Plus className="w-4 h-4" strokeWidth={2.2} />
            <span>Create AI</span>
          </button>
        </header>

        {/* INBOX · WAITING APPROVALS */}
        <section aria-label="Approval inbox" className="space-y-2.5">
          <div className="flex items-center justify-between">
            <h2 className="text-[12px] font-semibold text-[var(--fg2)] tabular-nums">
              Inbox · {approvals.length} waiting
            </h2>
          </div>

          {approvals.length === 0 ? (
            <div className="rounded-[14px] bg-[var(--bg)] border border-[var(--line)] p-6 text-center">
              <p className="text-[15px] font-semibold text-[var(--fg)]">You’re all caught up</p>
              <p className="text-[13px] text-[var(--fg2)] mt-1">
                When someone asks one of your AIs to reply or invites an AI to a group, it shows up
                here.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
              {approvals.map((req) => (
                <div
                  key={req.id}
                  className="rounded-[14px] bg-[var(--bg)] border border-[var(--line)] p-4 flex flex-col justify-between gap-3"
                >
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => onJumpToApprovalChat(req)}
                        className="text-left group cursor-pointer"
                      >
                        <p className="text-[14.5px] font-semibold text-[var(--fg)] group-hover:text-[var(--accent)] transition-colors">
                          {req.title}
                        </p>
                        <p className="text-[12px] text-[var(--fg2)] mt-0.5">
                          {req.aiName} · in {req.chatName}
                        </p>
                      </button>
                      <span className="text-[11.5px] text-[var(--fg3)] tabular-nums shrink-0">
                        {req.time}
                      </span>
                    </div>

                    <p className="mt-2.5 text-[13.5px] text-[var(--fg)] bg-[var(--fill)]/70 rounded-[10px] px-3 py-2 leading-snug">
                      {req.messageSnippet}
                    </p>
                  </div>

                  <div className="flex items-center gap-2 flex-wrap">
                    <button
                      type="button"
                      onClick={() => onApproveRequest(req.id, false)}
                      className="px-3.5 py-1.5 rounded-[9px] bg-[var(--accent)] text-white text-[13px] font-semibold hover:opacity-90 transition-opacity cursor-pointer"
                    >
                      {req.kind === 'consent' ? 'Allow' : 'Approve'}
                    </button>
                    {req.kind !== 'consent' && (
                      <button
                        type="button"
                        onClick={() => onApproveRequest(req.id, true)}
                        className="px-3 py-1.5 rounded-[9px] bg-[var(--fill)] text-[var(--fg)] text-[13px] font-medium hover:opacity-85 transition-opacity cursor-pointer"
                      >
                        Always approve
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onDismissRequest(req.id)}
                      className="px-3 py-1.5 rounded-[9px] text-[var(--fg2)] hover:bg-[var(--fill)] text-[13px] font-medium transition-colors cursor-pointer"
                    >
                      Dismiss
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* MY AIS */}
        <section aria-label="My AIs" className="space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-[12px] font-semibold text-[var(--fg2)] tabular-nums">
              My AIs · {myAis.length} of {planLimits.ais} ({planLabel} plan)
            </h2>
          </div>

          {myAis.length === 0 ? (
            <div className="rounded-[14px] bg-[var(--bg)] border border-[var(--line)] p-6 text-center space-y-3">
              <p className="text-[15px] font-semibold text-[var(--fg)]">No AIs yet</p>
              <p className="text-[13px] text-[var(--fg2)] max-w-[44ch] mx-auto">
                People start with zero AIs by default. Create your first AI to get a private chat
                with it — it never joins any other chat without consent.
              </p>
              <button
                type="button"
                onClick={onOpenCreateAi}
                className="inline-flex items-center gap-1.5 h-9 px-4 rounded-[9px] bg-[var(--accent)] text-white text-[13px] font-semibold hover:opacity-90 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>Create your first AI</span>
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {myAis.map((ai) => {
                const pct = formatUsagePercent(ai.usedToday, ai.dailyLimit);
                const isLimit = ai.status === 'limit';
                const isError = ai.status === 'error';

                return (
                  <div
                    key={ai.id}
                    className="rounded-[14px] bg-[var(--bg)] border border-[var(--line)] p-4 flex flex-col justify-between gap-3"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedAiId(ai.id);
                          setSubScreen('detail');
                        }}
                        className="flex items-center gap-3 text-left min-w-0 cursor-pointer group"
                      >
                        <Avatar
                          name={ai.name}
                          isAi
                          pattern={ai.pattern}
                          limitRing={isLimit}
                          size="md"
                        />
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <p className="text-[15px] font-semibold text-[var(--fg)] group-hover:text-[var(--accent)] transition-colors">
                              {ai.name}
                            </p>
                            {ai.marketplaceUpdateAvailable && (
                              <span className="text-[11px] font-semibold text-[var(--accent)] bg-[var(--accent-soft)] px-1.5 py-0.5 rounded-[5px]">
                                Update available
                              </span>
                            )}
                            {ai.marketplaceRemovedByAdmin && (
                              <span className="text-[11px] font-semibold text-[var(--warn)] bg-[var(--warn-soft)] px-1.5 py-0.5 rounded-[5px]">
                                Removed from marketplace
                              </span>
                            )}
                          </div>
                          <p className="text-[12.5px] text-[var(--fg2)] truncate">
                            {ai.role} · {ai.model}
                          </p>
                        </div>
                      </button>

                      <div className="text-right shrink-0">
                        <p className="text-[13.5px] font-semibold text-[var(--fg)] tabular-nums">
                          {ai.usedToday}/{ai.dailyLimit}
                        </p>
                        <p className="text-[11px] text-[var(--fg2)]">today</p>
                      </div>
                    </div>

                    {/* Usage progress bar */}
                    <div className="h-1.5 w-full rounded-full bg-[var(--fill)] overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all duration-300 ${
                          isError
                            ? 'bg-[var(--danger)]'
                            : isLimit || pct >= 85
                              ? 'bg-[var(--warn)]'
                              : 'bg-[var(--accent)]'
                        }`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>

                    {/* Status footer */}
                    <div className="flex items-center justify-between gap-2 text-[12.5px]">
                      {isLimit ? (
                        <>
                          <span className="inline-flex items-center gap-1.5 text-[var(--warn)] font-medium">
                            <Clock className="w-3.5 h-3.5 shrink-0" />
                            <span>Limit reached · resets {ai.resetIn || 'at 00:00 UTC'}</span>
                          </span>
                          <button
                            type="button"
                            onClick={() => onOpenRaiseLimit(ai)}
                            className="px-3 py-1 rounded-[8px] bg-[var(--warn-soft)] text-[var(--warn)] font-semibold hover:opacity-85 cursor-pointer shrink-0"
                          >
                            Raise
                          </button>
                        </>
                      ) : isError ? (
                        <>
                          <span className="inline-flex items-center gap-1.5 text-[var(--danger)] font-medium truncate">
                            <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                            <span className="truncate">
                              {ai.errorReason ||
                                (ai.provider === 'hai'
                                  ? 'Last reply failed — send a message to retry'
                                  : 'Provider key needed')}
                            </span>
                          </span>
                          {ai.provider === 'hai' ? (
                            <button
                              type="button"
                              onClick={() => onOpenAiChat(ai.id)}
                              className="px-3 py-1 rounded-[8px] bg-[var(--fill)] text-[var(--fg)] font-semibold hover:opacity-85 cursor-pointer shrink-0"
                            >
                              Retry in chat
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => onOpenFixKey(ai)}
                              className="px-3 py-1 rounded-[8px] bg-[var(--danger)] text-white font-semibold hover:opacity-90 cursor-pointer shrink-0"
                            >
                              Fix key
                            </button>
                          )}
                        </>
                      ) : (
                        <>
                          <span className="text-[var(--fg2)] truncate">
                            {ai.personalityName || ai.personality} · resets {ai.resetIn || 'at 00:00 UTC'}
                          </span>
                          <div className="flex items-center gap-2 shrink-0">
                            <button
                              type="button"
                              onClick={() => onOpenAiChat(ai.id)}
                              title="Open private chat"
                              className="inline-flex items-center gap-1 text-[var(--fg2)] hover:text-[var(--fg)] font-medium cursor-pointer"
                            >
                              <MessageSquare className="w-3.5 h-3.5" />
                              <span>Chat</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedAiId(ai.id);
                                setSubScreen('detail');
                              }}
                              className="text-[var(--accent)] hover:underline font-medium cursor-pointer"
                            >
                              Details
                            </button>
                          </div>
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* SPEND THIS MONTH + BUILD AND MANAGE */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {/* Monthly Spend (always labelled estimate) */}
          <div className="rounded-[14px] bg-[var(--bg)] border border-[var(--line)] p-4 flex flex-col justify-between gap-3">
            <div>
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-[13px] font-semibold text-[var(--fg)]">
                  <Wallet className="w-4 h-4 text-[var(--fg2)]" />
                  <span>Spend this month (estimate)</span>
                </div>
                {!editingCap ? (
                  <button
                    type="button"
                    onClick={() => {
                      setCapInput(String(monthlyCap));
                      setEditingCap(true);
                    }}
                    className="text-[12.5px] font-medium text-[var(--accent)] hover:underline cursor-pointer"
                  >
                    Edit cap
                  </button>
                ) : (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      const val = Number(capInput);
                      if (!Number.isNaN(val) && val >= 5) {
                        onUpdateMonthlyCap(val);
                      }
                      setEditingCap(false);
                    }}
                    className="flex items-center gap-1.5"
                  >
                    <input
                      type="number"
                      min={5}
                      step={5}
                      value={capInput}
                      onChange={(e) => setCapInput(e.target.value)}
                      aria-label="Monthly budget cap"
                      className="w-20 h-7 px-2 rounded-[6px] bg-[var(--fill)] text-[13px] text-[var(--fg)] tabular-nums"
                    />
                    <button
                      type="submit"
                      aria-label="Save budget cap"
                      className="w-7 h-7 rounded-[6px] bg-[var(--accent)] text-white flex items-center justify-center cursor-pointer"
                    >
                      <Check className="w-3.5 h-3.5" />
                    </button>
                  </form>
                )}
              </div>

              {(() => {
                const effectiveMonthSpend = usageSummary
                  ? usageSummary.totals.costEstimate
                  : monthlySpend;
                const effectiveSpendPct = formatUsagePercent(effectiveMonthSpend, monthlyCap);
                const totalTokens = usageSummary
                  ? usageSummary.totals.tokensIn + usageSummary.totals.tokensOut
                  : 0;
                const formatTokensShort = (n: number): string =>
                  n >= 1_000_000
                    ? `${(n / 1_000_000).toFixed(1)}M`
                    : n >= 1_000
                      ? `${(n / 1_000).toFixed(1)}k`
                      : String(n);

                return (
                  <>
                    <p className="text-[22px] font-bold text-[var(--fg)] tabular-nums mt-2">
                      ${effectiveMonthSpend.toFixed(2)}{' '}
                      <span className="text-[14px] font-normal text-[var(--fg2)]">
                        of ${monthlyCap.toFixed(2)} (estimate)
                      </span>
                    </p>

                    {usageSummary && (
                      <p className="text-[12px] text-[var(--fg2)] tabular-nums mt-1">
                        {usageSummary.totals.messages.toLocaleString()} messages ·{' '}
                        {formatTokensShort(totalTokens)} tokens this month
                      </p>
                    )}

                    <div className="h-2 w-full rounded-full bg-[var(--fill)] overflow-hidden mt-3">
                      <div
                        className={`h-full rounded-full transition-all duration-300 ${
                          effectiveSpendPct >= 85 ? 'bg-[var(--warn)]' : 'bg-[var(--accent)]'
                        }`}
                        style={{ width: `${effectiveSpendPct}%` }}
                      />
                    </div>

                    {usageSummary && usageSummary.ais.length > 0 && (
                      <ul className="mt-3 pt-2.5 border-t border-[var(--line)]/70 space-y-1.5">
                        {usageSummary.ais.slice(0, 4).map((item) => (
                          <li
                            key={item.aiId}
                            className="flex items-center justify-between gap-2 text-[12px] tabular-nums"
                          >
                            <span className="text-[var(--fg)] font-medium truncate">
                              {item.aiName}
                            </span>
                            <span className="text-[var(--fg2)] shrink-0">
                              {item.messages} msgs · {formatTokensShort(item.tokensTotal)} tok · est. $
                              {item.costEstimate.toFixed(2)}
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </>
                );
              })()}
            </div>

            <p className="text-[12.5px] text-[var(--fg2)] leading-snug">
              Estimated from provider token prices. Limits and spend are visible only to you.
            </p>
          </div>

          {/* Build and Manage */}
          <div className="rounded-[14px] bg-[var(--bg)] border border-[var(--line)] overflow-hidden">
            <div className="px-4 py-2.5 border-b border-[var(--line)] text-[12px] font-semibold text-[var(--fg2)]">
              Build and manage
            </div>
            <div className="divide-y divide-[var(--line)]/70">
              {[
                {
                  id: 'create',
                  label: 'Create AI',
                  icon: Plus,
                  meta: `${myAis.length}/${planLimits.ais}`,
                  action: onOpenCreateAi,
                },
                {
                  id: 'keys',
                  label: 'Keys',
                  icon: KeyRound,
                  meta:
                    rejectedCount > 0
                      ? `${rejectedCount} needs key`
                      : availableKeys.length > 0
                        ? `${availableKeys.length} saved`
                        : 'Add key',
                  metaDanger: rejectedCount > 0,
                  action: () => setSubScreen('keys'),
                },
                {
                  id: 'personalities',
                  label: 'Personalities',
                  icon: SlidersHorizontal,
                  meta: String(personalities.length || 5),
                  action: () => setSubScreen('personalities'),
                },
                {
                  id: 'marketplace',
                  label: 'Marketplace',
                  icon: Store,
                  meta: 'Browse personas',
                  action: () => setSubScreen('market'),
                },
                {
                  id: 'arena',
                  label: 'Arena',
                  icon: Swords,
                  meta: 'Leaderboard & practice',
                  action: () => setSubScreen('arena'),
                },
                {
                  id: 'plans',
                  label: 'Plans',
                  icon: Sparkles,
                  meta: planLabel,
                  action: () => setSubScreen('plans'),
                },
              ].map((row) => {
                const Icon = row.icon;
                return (
                  <button
                    key={row.id}
                    type="button"
                    onClick={row.action}
                    className="w-full px-4 py-3 flex items-center justify-between gap-3 text-left hover:bg-[var(--fill)]/60 transition-colors cursor-pointer"
                  >
                    <div className="flex items-center gap-3">
                      <Icon className="w-4 h-4 text-[var(--fg2)]" strokeWidth={1.9} />
                      <span className="text-[14px] font-medium text-[var(--fg)]">{row.label}</span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      {row.meta && (
                        <span
                          className={`text-[12.5px] font-medium ${
                            row.metaDanger ? 'text-[var(--danger)]' : 'text-[var(--fg2)]'
                          }`}
                        >
                          {row.meta}
                        </span>
                      )}
                      <ChevronRight className="w-4 h-4 text-[var(--fg3)]" />
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </main>
  );
});
AIsView.displayName = 'AIsView';
