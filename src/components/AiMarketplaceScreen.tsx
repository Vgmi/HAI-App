import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Check,
  Flag,
  KeyRound,
  Plus,
  Search,
  Sparkles,
  Store,
  Upload,
} from 'lucide-react';
import {
  MARKET_ABOUT_MAX_CHARS,
  MARKET_CATEGORIES,
  MARKET_LISTINGS_PER_USER,
  MARKET_PAGE,
  MODEL_ALLOWLIST,
  MODEL_PRICES,
  PLANS,
  type MarketCategory,
} from '../config';
import {
  fetchMarketListingsApi,
  fetchMyMarketListingsApi,
  installMarketListingApi,
  publishMarketListingApi,
  unpublishMarketListingApi,
} from '../lib/apiClient';
import type {
  AIMember,
  AvatarPattern,
  HydratedAiProfile,
  KeyMetaDoc,
  KeyProvider,
  MarketInstallResponse,
  MarketplaceListingItem,
  PersonalityItem,
  UpdateAiRequest,
  UserPlan,
} from '../types';
import { AiTag, Avatar } from './Avatar';
import { SheetFrame } from './Overlays';

const FIRST_PUBLISH_CONFIRMATION_COPY =
  'I wrote this persona and I am responsible for it.';

const PATTERNS: readonly AvatarPattern[] = [
  'atlas',
  'orbit',
  'pixel',
  'quill',
  'ledger',
  'sage',
];

function nameToPattern(name: string): AvatarPattern {
  let hash = 0;
  for (let i = 0; i < name.length; i++) {
    hash = (hash * 31 + name.charCodeAt(i)) >>> 0;
  }
  return PATTERNS[hash % PATTERNS.length];
}

function formatInstallBadge(installs: number): string {
  const count = Number.isFinite(installs) ? Math.max(0, Math.floor(installs)) : 0;
  if (count === 0) return 'New';
  if (count === 1) return '1 install';
  return `${count.toLocaleString('en-US')} installs`;
}

const SAMPLE_MARKET_LISTINGS: MarketplaceListingItem[] = [
  {
    id: 'official_ada',
    creatorUid: 'hai_official',
    creatorName: 'HAI',
    aiName: 'Ada',
    sourceAiId: null,
    about: 'Patient study partner that explains tricky concepts step by step with concrete examples.',
    tag: 'Learning',
    version: 1,
    status: 'live',
    removedBy: null,
    installs: 0,
    official: true,
    createdAtMs: Date.now() - 1000 * 60 * 30,
  },
  {
    id: 'official_brief',
    creatorUid: 'hai_official',
    creatorName: 'HAI',
    aiName: 'Brief',
    sourceAiId: null,
    about: 'Turns messy meeting threads into crisp action lists, owners, and open questions.',
    tag: 'Work',
    version: 1,
    status: 'live',
    removedBy: null,
    installs: 14,
    official: true,
    createdAtMs: Date.now() - 1000 * 60 * 60 * 2,
  },
  {
    id: 'official_pantry',
    creatorUid: 'hai_official',
    creatorName: 'HAI',
    aiName: 'Pantry',
    sourceAiId: null,
    about: 'Quick weeknight meal ideas and swap suggestions built around whatever is in your fridge.',
    tag: 'Food',
    version: 1,
    status: 'live',
    removedBy: null,
    installs: 6,
    official: true,
    createdAtMs: Date.now() - 1000 * 60 * 60 * 5,
  },
  {
    id: 'sample_compass',
    creatorUid: 'u_maya',
    creatorName: 'Maya Chen',
    aiName: 'Compass',
    sourceAiId: null,
    about: 'Builds calm 48-hour weekend city itineraries with walking routes and neighborhood cafés.',
    tag: 'Travel',
    version: 2,
    status: 'live',
    removedBy: null,
    installs: 29,
    official: false,
    createdAtMs: Date.now() - 1000 * 60 * 60 * 12,
  },
  {
    id: 'sample_clause',
    creatorUid: 'u_daniel',
    creatorName: 'Daniel Okafor',
    aiName: 'Clause',
    sourceAiId: null,
    about: 'Highlights rental lease clauses and contract jargon in plain English for quick review.',
    tag: 'Legal',
    version: 1,
    status: 'live',
    removedBy: null,
    installs: 0,
    official: false,
    createdAtMs: Date.now() - 1000 * 60 * 60 * 20,
  },
];

const BYO_PROVIDERS: readonly KeyProvider[] = ['google', 'openai', 'anthropic'];

const BYO_PROVIDER_LABELS: Record<KeyProvider, string> = {
  google: 'Google Gemini (your key)',
  openai: 'OpenAI (your key)',
  anthropic: 'Anthropic (your key)',
};

/* ============================================================================
 * Key & Model setup step (opened after installing a community persona)
 * ============================================================================ */

export interface MarketInstallKeyStepSheetProps {
  open: boolean;
  ai: { id: string; name: string; provider?: string; model?: string; keyId?: string | null } | null;
  suggestedModelNote?: string;
  availableKeys: Array<KeyMetaDoc & { id: string }>;
  onClose: () => void;
  onSaveKeyAndModel: (aiId: string, patch: UpdateAiRequest) => Promise<boolean> | boolean;
  onOpenAddKey: (defaultProvider?: KeyProvider, onCreated?: (newKeyId: string) => void) => void;
  onOpenAiChat?: (aiId: string) => void;
}

export const MarketInstallKeyStepSheet: React.FC<MarketInstallKeyStepSheetProps> = ({
  open,
  ai,
  suggestedModelNote = '',
  availableKeys,
  onClose,
  onSaveKeyAndModel,
  onOpenAddKey,
  onOpenAiChat,
}) => {
  const initialProvider: KeyProvider =
    ai?.provider === 'openai' || ai?.provider === 'anthropic' || ai?.provider === 'google'
      ? ai.provider
      : 'google';
  const [provider, setProvider] = useState<KeyProvider>(initialProvider);
  const [model, setModel] = useState<string>(MODEL_ALLOWLIST[initialProvider][0]);
  const [keyId, setKeyId] = useState<string>(ai?.keyId ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !ai) return;
    const prov: KeyProvider =
      ai.provider === 'openai' || ai.provider === 'anthropic' || ai.provider === 'google'
        ? ai.provider
        : 'google';
    setProvider(prov);
    setModel(
      ai.model && (MODEL_ALLOWLIST[prov] as readonly string[]).includes(ai.model)
        ? ai.model
        : MODEL_ALLOWLIST[prov][0]
    );
    const firstMatchingKey = availableKeys.find(
      (k) => k.provider === prov && k.status !== 'revoked'
    );
    setKeyId(ai.keyId || firstMatchingKey?.id || '');
    setError(null);
  }, [open, ai, availableKeys]);

  if (!ai) return null;

  const matchingKeys = availableKeys.filter(
    (k) => k.provider === provider && k.status !== 'revoked'
  );
  const models = MODEL_ALLOWLIST[provider];
  const priceInfo = MODEL_PRICES[model];

  return (
    <SheetFrame
      open={open}
      title={`Set up key & model for ${ai.name}`}
      subtitle="Marketplace personas run on your own key and daily limits. The creator’s key is never used."
      onClose={onClose}
    >
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (!keyId) {
            setError(`Select or add a ${provider} key so ${ai.name} can reply.`);
            return;
          }
          setSaving(true);
          setError(null);
          try {
            const ok = await onSaveKeyAndModel(ai.id, {
              provider,
              model,
              keyId,
            });
            if (ok) {
              onClose();
              onOpenAiChat?.(ai.id);
            } else {
              setError('Could not save key and model. Try again.');
            }
          } finally {
            setSaving(false);
          }
        }}
        className="space-y-3.5"
      >
        {suggestedModelNote && (
          <div className="rounded-[10px] bg-[var(--fill)]/70 px-3.5 py-2.5 text-[12.5px] text-[var(--fg2)]">
            <span className="font-semibold text-[var(--fg)]">Creator note:</span>{' '}
            {suggestedModelNote}
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label
              htmlFor="market-setup-provider"
              className="block text-[12px] font-medium text-[var(--fg2)] mb-1"
            >
              Provider
            </label>
            <select
              id="market-setup-provider"
              value={provider}
              onChange={(e) => {
                const next = e.target.value as KeyProvider;
                setProvider(next);
                setModel(MODEL_ALLOWLIST[next][0]);
                const firstKey = availableKeys.find(
                  (k) => k.provider === next && k.status !== 'revoked'
                );
                setKeyId(firstKey?.id ?? '');
                setError(null);
              }}
              className="w-full h-10 px-3 rounded-[10px] bg-[var(--fill)] text-[13.5px] text-[var(--fg)]"
            >
              {BYO_PROVIDERS.map((prov) => (
                <option key={prov} value={prov}>
                  {BYO_PROVIDER_LABELS[prov]}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label
              htmlFor="market-setup-model"
              className="block text-[12px] font-medium text-[var(--fg2)] mb-1"
            >
              Model
            </label>
            <select
              id="market-setup-model"
              value={model}
              onChange={(e) => setModel(e.target.value)}
              className="w-full h-10 px-3 rounded-[10px] bg-[var(--fill)] text-[13.5px] text-[var(--fg)]"
            >
              {models.map((m, idx) => (
                <option key={m} value={m}>
                  {m} {idx === 0 ? '(cheaper)' : '(stronger)'}
                </option>
              ))}
            </select>
            {priceInfo && (
              <p className="text-[11px] text-[var(--fg3)] mt-1">
                Est. ${priceInfo.inputPerMillion.toFixed(2)} / $
                {priceInfo.outputPerMillion.toFixed(2)} per 1M tokens (estimate)
              </p>
            )}
          </div>
        </div>

        <div>
          <div className="flex items-center justify-between gap-2 mb-1">
            <label
              htmlFor="market-setup-key"
              className="text-[12px] font-medium text-[var(--fg2)]"
            >
              Your {provider} key
            </label>
            <button
              type="button"
              onClick={() =>
                onOpenAddKey(provider, (newKeyId) => {
                  setKeyId(newKeyId);
                  setError(null);
                })
              }
              className="text-[12px] font-semibold text-[var(--accent)] hover:underline cursor-pointer"
            >
              + Add key
            </button>
          </div>
          <select
            id="market-setup-key"
            value={keyId}
            onChange={(e) => {
              setKeyId(e.target.value);
              setError(null);
            }}
            className="w-full h-10 px-3 rounded-[10px] bg-[var(--fill)] text-[13.5px] text-[var(--fg)]"
          >
            <option value="">Select a saved key…</option>
            {matchingKeys.map((k) => (
              <option key={k.id} value={k.id}>
                {k.provider} ••••{k.last4} ({k.status})
              </option>
            ))}
          </select>
        </div>

        {error && (
          <p role="alert" className="text-[12.5px] text-[var(--danger)]">
            {error}
          </p>
        )}

        <div className="flex items-center justify-between gap-2 pt-1">
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 h-10 rounded-[10px] bg-[var(--fill)] text-[13px] font-medium text-[var(--fg2)] hover:text-[var(--fg)] cursor-pointer"
          >
            Set up later
          </button>
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-1.5 px-4 h-10 rounded-[10px] bg-[var(--accent)] text-white text-[13.5px] font-semibold hover:opacity-90 disabled:opacity-50 cursor-pointer"
          >
            <KeyRound className="w-4 h-4" />
            <span>{saving ? 'Saving…' : 'Save key & finish'}</span>
          </button>
        </div>
      </form>
    </SheetFrame>
  );
};

/* ============================================================================
 * Publish to Marketplace Sheet
 * ============================================================================ */

export interface PublishMarketSheetProps {
  open: boolean;
  myAis: AIMember[];
  initialAiId?: string | null;
  userPlan: UserPlan;
  publishConfirmed: boolean;
  activeListingsCount: number;
  maxListings: number;
  onClose: () => void;
  onOpenPlans: () => void;
  onPublish: (payload: {
    aiId: string;
    about: string;
    tag: MarketCategory;
    confirmedResponsibility: boolean;
    suggestedModelNote?: string;
  }) => Promise<{ ok: boolean; error?: string }>;
}

export const PublishMarketSheet: React.FC<PublishMarketSheetProps> = ({
  open,
  myAis,
  initialAiId = null,
  userPlan,
  publishConfirmed,
  activeListingsCount,
  maxListings,
  onClose,
  onOpenPlans,
  onPublish,
}) => {
  const canPublish =
    userPlan === 'plus' || userPlan === 'team' ? PLANS.plus.publish : PLANS.free.publish;
  const eligibleAis = useMemo(
    () => myAis.filter((a) => !a.installedFromListingId),
    [myAis]
  );

  const [aiId, setAiId] = useState<string>(initialAiId || eligibleAis[0]?.id || '');
  const [about, setAbout] = useState('');
  const [tag, setTag] = useState<MarketCategory>('Work');
  const [suggestedModelNote, setSuggestedModelNote] = useState('');
  const [confirmed, setConfirmed] = useState(publishConfirmed);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const pickedId = initialAiId || eligibleAis[0]?.id || '';
    const pickedAi = eligibleAis.find((a) => a.id === pickedId) ?? eligibleAis[0];
    setAiId(pickedAi?.id ?? '');
    setAbout((pickedAi?.about || '').slice(0, MARKET_ABOUT_MAX_CHARS));
    setTag('Work');
    setSuggestedModelNote('');
    setConfirmed(publishConfirmed);
    setError(null);
  }, [open, initialAiId, eligibleAis, publishConfirmed]);

  return (
    <SheetFrame
      open={open}
      title="Publish persona to Marketplace"
      subtitle="Others can copy your AI’s persona and run it on their own key and limits. Your key is never shared."
      onClose={onClose}
    >
      {!canPublish ? (
        <div className="space-y-4">
          <div className="rounded-[12px] bg-[var(--warn-soft)] p-4 text-[13px] text-[var(--warn)] space-y-2">
            <p className="font-semibold">Plus required to publish</p>
            <p>
              Anyone, via the marketplace · Others can copy its persona and use their own key.
              Requires Plus.
            </p>
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 h-10 rounded-[10px] bg-[var(--fill)] text-[13px] font-medium text-[var(--fg)] cursor-pointer"
            >
              Close
            </button>
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenPlans();
              }}
              className="inline-flex items-center gap-1.5 px-4 h-10 rounded-[10px] bg-[var(--accent)] text-white text-[13.5px] font-semibold cursor-pointer"
            >
              <Sparkles className="w-4 h-4" />
              <span>See plans</span>
            </button>
          </div>
        </div>
      ) : (
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!aiId) {
              setError('Select one of your AIs to publish.');
              return;
            }
            const cleanAbout = about.trim();
            if (!cleanAbout || cleanAbout.length > MARKET_ABOUT_MAX_CHARS) {
              setError(`Enter a short description (1–${MARKET_ABOUT_MAX_CHARS} characters).`);
              return;
            }
            if (!publishConfirmed && !confirmed) {
              setError(`Please confirm: "${FIRST_PUBLISH_CONFIRMATION_COPY}"`);
              return;
            }
            setBusy(true);
            setError(null);
            try {
              const res = await onPublish({
                aiId,
                about: cleanAbout,
                tag,
                confirmedResponsibility: confirmed || publishConfirmed,
                suggestedModelNote: suggestedModelNote.trim() || undefined,
              });
              if (res.ok) {
                onClose();
              } else {
                setError(res.error || 'Could not publish persona.');
              }
            } finally {
              setBusy(false);
            }
          }}
          className="space-y-3.5"
        >
          <p className="text-[12px] text-[var(--fg2)]">
            Active or pending listings: <strong className="text-[var(--fg)]">{activeListingsCount}/{maxListings}</strong>.
            New listings start as pending until reviewed. Persona instructions are copied at publish
            time and cannot contain URLs, emails, or API keys.
          </p>

          <div>
            <label
              htmlFor="market-publish-ai"
              className="block text-[12px] font-medium text-[var(--fg2)] mb-1"
            >
              AI to publish
            </label>
            <select
              id="market-publish-ai"
              value={aiId}
              onChange={(e) => {
                const nextId = e.target.value;
                setAiId(nextId);
                const found = eligibleAis.find((a) => a.id === nextId);
                if (found?.about && !about.trim()) {
                  setAbout(found.about.slice(0, MARKET_ABOUT_MAX_CHARS));
                }
              }}
              className="w-full h-10 px-3 rounded-[10px] bg-[var(--fill)] text-[13.5px] text-[var(--fg)]"
            >
              {eligibleAis.length === 0 ? (
                <option value="">No original AIs available</option>
              ) : (
                eligibleAis.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name} ({a.personalityName || a.personality})
                  </option>
                ))
              )}
            </select>
          </div>

          <div>
            <label
              htmlFor="market-publish-category"
              className="block text-[12px] font-medium text-[var(--fg2)] mb-1"
            >
              Category
            </label>
            <select
              id="market-publish-category"
              value={tag}
              onChange={(e) => setTag(e.target.value as MarketCategory)}
              className="w-full h-10 px-3 rounded-[10px] bg-[var(--fill)] text-[13.5px] text-[var(--fg)]"
            >
              {MARKET_CATEGORIES.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </select>
          </div>

          <div>
            <div className="flex items-center justify-between mb-1">
              <label
                htmlFor="market-publish-about"
                className="text-[12px] font-medium text-[var(--fg2)]"
              >
                About (shown publicly; instructions stay hidden until installed)
              </label>
              <span className="text-[11px] text-[var(--fg3)] tabular-nums">
                {about.trim().length}/{MARKET_ABOUT_MAX_CHARS}
              </span>
            </div>
            <textarea
              id="market-publish-about"
              rows={3}
              maxLength={MARKET_ABOUT_MAX_CHARS}
              value={about}
              onChange={(e) => {
                setAbout(e.target.value);
                if (error) setError(null);
              }}
              placeholder="Explain what this persona helps with in 1–2 sentences…"
              className="w-full px-3 py-2 rounded-[10px] bg-[var(--fill)] text-[13.5px] text-[var(--fg)] placeholder:text-[var(--fg3)] resize-none"
            />
          </div>

          <div>
            <label
              htmlFor="market-publish-model-note"
              className="block text-[12px] font-medium text-[var(--fg2)] mb-1"
            >
              Suggested model note (optional)
            </label>
            <input
              id="market-publish-model-note"
              type="text"
              maxLength={120}
              value={suggestedModelNote}
              onChange={(e) => setSuggestedModelNote(e.target.value)}
              placeholder="e.g. Works best with fast chat models"
              className="w-full h-10 px-3 rounded-[10px] bg-[var(--fill)] text-[13.5px] text-[var(--fg)]"
            />
          </div>

          {!publishConfirmed && (
            <label className="flex items-start gap-2.5 rounded-[10px] bg-[var(--fill)]/80 px-3.5 py-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={confirmed}
                onChange={(e) => {
                  setConfirmed(e.target.checked);
                  if (error) setError(null);
                }}
                className="w-4 h-4 mt-0.5 accent-[var(--accent)] shrink-0"
              />
              <span className="text-[12.5px] text-[var(--fg)] leading-snug">
                {FIRST_PUBLISH_CONFIRMATION_COPY}
              </span>
            </label>
          )}

          {error && (
            <p
              role="alert"
              className="rounded-[10px] bg-[var(--danger-soft)] px-3 py-2 text-[12.5px] text-[var(--danger)]"
            >
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={busy || eligibleAis.length === 0}
            className="w-full h-10 rounded-[10px] bg-[var(--accent)] text-white text-[14px] font-semibold hover:opacity-90 disabled:opacity-50 cursor-pointer"
          >
            {busy ? 'Publishing…' : 'Submit to Marketplace'}
          </button>
        </form>
      )}
    </SheetFrame>
  );
};

/* ============================================================================
 * Main Marketplace Screen (ai-market)
 * ============================================================================ */

interface AiMarketplaceScreenProps {
  isLiveMode: boolean;
  myAis: AIMember[];
  userPlan: UserPlan;
  availableKeys: Array<KeyMetaDoc & { id: string }>;
  onBack: () => void;
  onOpenPlans: () => void;
  onOpenAiChat: (aiId: string) => void;
  onOpenAddKey: (defaultProvider?: KeyProvider, onCreated?: (newKeyId: string) => void) => void;
  onUpdateAi: (aiId: string, patch: UpdateAiRequest) => Promise<boolean> | boolean;
  onInstalledFromMarket?: (result: MarketInstallResponse) => void;
  onSampleInstallListing?: (listing: MarketplaceListingItem) => {
    id: string;
    name: string;
    provider: string;
    model: string;
    needsKeySetup: boolean;
  };
  initialPublishAiId?: string | null;
  onClearInitialPublishAiId?: () => void;
  onReportListing?: (listing: MarketplaceListingItem) => void;
}

export const AiMarketplaceScreen: React.FC<AiMarketplaceScreenProps> = ({
  isLiveMode,
  myAis,
  userPlan,
  availableKeys,
  onBack,
  onOpenPlans,
  onOpenAiChat,
  onOpenAddKey,
  onUpdateAi,
  onInstalledFromMarket,
  onSampleInstallListing,
  initialPublishAiId = null,
  onClearInitialPublishAiId,
  onReportListing,
}) => {
  const [tab, setTab] = useState<'browse' | 'mine'>('browse');
  const [selectedTag, setSelectedTag] = useState<string>('');
  const [searchInput, setSearchInput] = useState<string>('');
  const [debouncedQ, setDebouncedQ] = useState<string>('');

  const [listings, setListings] = useState<MarketplaceListingItem[]>(
    isLiveMode ? [] : SAMPLE_MARKET_LISTINGS
  );
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(isLiveMode);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [myListings, setMyListings] = useState<MarketplaceListingItem[]>([]);
  const [publishConfirmed, setPublishConfirmed] = useState(false);
  const [activeCount, setActiveCount] = useState(0);
  const [maxListings, setMaxListings] = useState(MARKET_LISTINGS_PER_USER);

  const [installingId, setInstallingId] = useState<string | null>(null);
  const [unpublishingId, setUnpublishingId] = useState<string | null>(null);
  const [statusBanner, setStatusBanner] = useState<{
    tone: 'ok' | 'danger';
    text: string;
    chatAiId?: string;
  } | null>(null);

  // Publish sheet & post-install key+model setup sheet
  const [publishOpen, setPublishOpen] = useState(false);
  const [publishAiId, setPublishAiId] = useState<string | null>(null);
  const [keySetupTarget, setKeySetupTarget] = useState<{
    ai: { id: string; name: string; provider?: string; model?: string; keyId?: string | null };
    suggestedModelNote: string;
  } | null>(null);

  useEffect(() => {
    if (!initialPublishAiId) return;
    setPublishAiId(initialPublishAiId);
    setPublishOpen(true);
    onClearInitialPublishAiId?.();
  }, [initialPublishAiId, onClearInitialPublishAiId]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedQ(searchInput.trim().toLowerCase());
    }, 180);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const loadBrowse = useCallback(
    async (cursor?: string) => {
      if (!isLiveMode) {
        const filtered = SAMPLE_MARKET_LISTINGS.filter((item) => {
          if (selectedTag && item.tag !== selectedTag) return false;
          if (debouncedQ && !item.aiName.toLowerCase().startsWith(debouncedQ)) return false;
          return true;
        });
        setListings(filtered);
        setHasMore(false);
        setNextCursor(null);
        setLoading(false);
        setError(null);
        return;
      }

      if (cursor) {
        setLoadingMore(true);
      } else {
        setLoading(true);
      }
      setError(null);

      const res = await fetchMarketListingsApi({
        tag: selectedTag || undefined,
        q: debouncedQ || undefined,
        after: cursor,
        limit: MARKET_PAGE,
      });

      if (res.ok) {
        setListings((prev) => (cursor ? [...prev, ...res.data.items] : res.data.items));
        setNextCursor(res.data.nextCursor);
        setHasMore(res.data.hasMore);
      } else {
        setError(res.message || 'Could not load Marketplace listings.');
      }

      setLoading(false);
      setLoadingMore(false);
    },
    [isLiveMode, selectedTag, debouncedQ]
  );

  const loadMine = useCallback(async () => {
    if (!isLiveMode) return;
    const res = await fetchMyMarketListingsApi();
    if (res.ok) {
      setMyListings(res.data.items);
      setPublishConfirmed(res.data.publishConfirmed);
      setActiveCount(res.data.activeCount);
      setMaxListings(res.data.maxListings);
    }
  }, [isLiveMode]);

  useEffect(() => {
    void loadBrowse();
  }, [loadBrowse]);

  useEffect(() => {
    void loadMine();
  }, [loadMine]);

  const handleInstall = async (listing: MarketplaceListingItem) => {
    if (installingId) return;
    setInstallingId(listing.id);
    setStatusBanner(null);

    try {
      if (!isLiveMode) {
        const sampleRes = onSampleInstallListing?.(listing);
        setListings((prev) =>
          prev.map((it) => (it.id === listing.id ? { ...it, installs: it.installs + 1 } : it))
        );
        if (sampleRes && sampleRes.needsKeySetup) {
          setKeySetupTarget({
            ai: {
              id: sampleRes.id,
              name: sampleRes.name,
              provider: sampleRes.provider,
              model: sampleRes.model,
              keyId: null,
            },
            suggestedModelNote: 'Works well with any general chat model.',
          });
        } else {
          setStatusBanner({
            tone: 'ok',
            text: `${listing.aiName} added to your AIs (official HAI persona — ready to chat).`,
            chatAiId: sampleRes?.id,
          });
        }
        return;
      }

      const res = await installMarketListingApi(listing.id);
      if (!res.ok) {
        setStatusBanner({
          tone: 'danger',
          text: res.message || 'Could not add this persona.',
        });
        return;
      }

      onInstalledFromMarket?.(res.data);
      setListings((prev) =>
        prev.map((it) => (it.id === listing.id ? { ...it, installs: it.installs + 1 } : it))
      );

      if (res.data.needsKeySetup) {
        setKeySetupTarget({
          ai: {
            id: res.data.ai.id,
            name: res.data.ai.name,
            provider: res.data.ai.provider,
            model: res.data.ai.model,
            keyId: res.data.ai.keyId,
          },
          suggestedModelNote: res.data.suggestedModelNote,
        });
      } else {
        setStatusBanner({
          tone: 'ok',
          text: `${res.data.ai.name} added to your AIs and ready on HAI Platform.`,
          chatAiId: res.data.ai.id,
        });
      }
    } finally {
      setInstallingId(null);
    }
  };

  const handleUnpublish = async (listingId: string) => {
    if (unpublishingId) return;
    setUnpublishingId(listingId);
    setStatusBanner(null);
    try {
      if (!isLiveMode) {
        setMyListings((prev) =>
          prev.map((it) =>
            it.id === listingId ? { ...it, status: 'removed', removedBy: 'creator' } : it
          )
        );
        setStatusBanner({
          tone: 'ok',
          text: 'Listing unpublished. People who already installed it keep their copy.',
        });
        return;
      }

      const res = await unpublishMarketListingApi(listingId);
      if (res.ok) {
        setStatusBanner({
          tone: 'ok',
          text: 'Listing unpublished. Installed copies keep working.',
        });
        void loadMine();
        void loadBrowse();
      } else {
        setStatusBanner({
          tone: 'danger',
          text: res.message || 'Could not unpublish listing.',
        });
      }
    } finally {
      setUnpublishingId(null);
    }
  };

  const handlePublishSubmit = async (payload: {
    aiId: string;
    about: string;
    tag: MarketCategory;
    confirmedResponsibility: boolean;
    suggestedModelNote?: string;
  }): Promise<{ ok: boolean; error?: string }> => {
    if (!isLiveMode) {
      const targetAi = myAis.find((a) => a.id === payload.aiId);
      const demoItem: MarketplaceListingItem = {
        id: `demo_${Date.now()}`,
        creatorUid: 'me',
        creatorName: 'You',
        aiName: targetAi?.name || 'Custom AI',
        sourceAiId: payload.aiId,
        about: payload.about,
        tag: payload.tag,
        version: 1,
        status: 'pending',
        removedBy: null,
        installs: 0,
        official: false,
        createdAtMs: Date.now(),
      };
      setMyListings((prev) => [demoItem, ...prev]);
      setPublishConfirmed(true);
      setActiveCount((c) => c + 1);
      setTab('mine');
      setStatusBanner({
        tone: 'ok',
        text: `${demoItem.aiName} submitted for review (status: pending).`,
      });
      return { ok: true };
    }

    const res = await publishMarketListingApi(payload);
    if (!res.ok) {
      return { ok: false, error: res.message || 'Could not publish persona.' };
    }
    setPublishConfirmed(res.data.publishConfirmed);
    setTab('mine');
    setStatusBanner({
      tone: 'ok',
      text: res.data.isNewVersion
        ? `Published v${res.data.listing.version} of ${res.data.listing.aiName}. Existing installers will see an update option.`
        : `${res.data.listing.aiName} submitted to the Marketplace (pending review).`,
    });
    void loadMine();
    void loadBrowse();
    return { ok: true };
  };

  return (
    <div className="max-w-[820px] mx-auto px-4 sm:px-6 py-5 space-y-5">
      {/* Header */}
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            type="button"
            onClick={onBack}
            aria-label="Back to AIs"
            className="w-9 h-9 rounded-[10px] border border-[var(--line)] bg-[var(--bg)] flex items-center justify-center text-[var(--fg)] hover:bg-[var(--fill)] cursor-pointer shrink-0"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>
          <div className="min-w-0">
            <h2 className="text-[19px] font-semibold text-[var(--fg)] leading-tight">
              Marketplace
            </h2>
            <p className="text-[12.5px] text-[var(--fg2)] truncate">
              Copy a persona into your own AI — runs on your own key and daily limits
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <div className="inline-flex rounded-[10px] bg-[var(--fill)] p-1">
            <button
              type="button"
              onClick={() => setTab('browse')}
              className={`px-3 py-1.5 rounded-[8px] text-[12.5px] font-semibold transition-colors cursor-pointer ${
                tab === 'browse'
                  ? 'bg-[var(--bg)] text-[var(--fg)] shadow-xs'
                  : 'text-[var(--fg2)] hover:text-[var(--fg)]'
              }`}
            >
              Browse
            </button>
            <button
              type="button"
              onClick={() => setTab('mine')}
              className={`px-3 py-1.5 rounded-[8px] text-[12.5px] font-semibold transition-colors cursor-pointer ${
                tab === 'mine'
                  ? 'bg-[var(--bg)] text-[var(--fg)] shadow-xs'
                  : 'text-[var(--fg2)] hover:text-[var(--fg)]'
              }`}
            >
              My listings
            </button>
          </div>

          <button
            type="button"
            onClick={() => {
              setPublishAiId(null);
              setPublishOpen(true);
            }}
            className="inline-flex items-center gap-1.5 px-3.5 h-9 rounded-[10px] bg-[var(--accent)] text-white text-[13px] font-semibold hover:opacity-90 cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>Publish</span>
          </button>
        </div>
      </div>

      {/* Status feedback banner */}
      {statusBanner && (
        <div
          role={statusBanner.tone === 'danger' ? 'alert' : 'status'}
          className={`rounded-[12px] px-4 py-3 text-[13px] flex items-center justify-between gap-3 ${
            statusBanner.tone === 'danger'
              ? 'bg-[var(--danger-soft)] text-[var(--danger)]'
              : 'bg-[var(--accent-soft)] text-[var(--accent)]'
          }`}
        >
          <div className="flex items-center gap-2 min-w-0">
            {statusBanner.tone === 'danger' ? (
              <AlertCircle className="w-4 h-4 shrink-0" />
            ) : (
              <Check className="w-4 h-4 shrink-0" />
            )}
            <span>{statusBanner.text}</span>
          </div>
          {statusBanner.chatAiId && (
            <button
              type="button"
              onClick={() => onOpenAiChat(statusBanner.chatAiId!)}
              className="text-[12.5px] font-semibold underline shrink-0 cursor-pointer"
            >
              Open chat
            </button>
          )}
        </div>
      )}

      {/* BROWSE TAB */}
      {tab === 'browse' && (
        <div className="space-y-4">
          {/* Prefix Search + Category Filter */}
          <div className="space-y-2.5">
            <div className="relative">
              <Search className="w-4 h-4 text-[var(--fg3)] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                aria-label="Search marketplace personas by name"
                placeholder="Search personas by name (prefix match)…"
                className="w-full h-10 pl-10 pr-3 rounded-[10px] bg-[var(--bg)] border border-[var(--line)] text-[14px] text-[var(--fg)] placeholder:text-[var(--fg3)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)]/40"
              />
            </div>

            <div
              role="tablist"
              aria-label="Marketplace categories"
              className="flex items-center gap-1.5 overflow-x-auto pb-1"
            >
              <button
                type="button"
                role="tab"
                aria-selected={selectedTag === ''}
                onClick={() => setSelectedTag('')}
                className={`px-3 py-1.5 rounded-[8px] text-[12.5px] font-medium shrink-0 transition-colors cursor-pointer ${
                  selectedTag === ''
                    ? 'bg-[var(--fg)] text-[var(--bg)]'
                    : 'bg-[var(--bg)] border border-[var(--line)] text-[var(--fg2)] hover:text-[var(--fg)]'
                }`}
              >
                All
              </button>
              {MARKET_CATEGORIES.map((category) => (
                <button
                  key={category}
                  type="button"
                  role="tab"
                  aria-selected={selectedTag === category}
                  onClick={() => setSelectedTag(category)}
                  className={`px-3 py-1.5 rounded-[8px] text-[12.5px] font-medium shrink-0 transition-colors cursor-pointer ${
                    selectedTag === category
                      ? 'bg-[var(--fg)] text-[var(--bg)]'
                      : 'bg-[var(--bg)] border border-[var(--line)] text-[var(--fg2)] hover:text-[var(--fg)]'
                  }`}
                >
                  {category}
                </button>
              ))}
            </div>
          </div>

          {loading ? (
            <div className="rounded-[14px] bg-[var(--bg)] border border-[var(--line)] p-8 text-center text-[13.5px] text-[var(--fg2)]">
              Loading personas…
            </div>
          ) : error ? (
            <div className="rounded-[14px] bg-[var(--danger-soft)] px-4 py-3 text-[13px] text-[var(--danger)] flex items-center justify-between gap-3">
              <span>{error}</span>
              <button
                type="button"
                onClick={() => void loadBrowse()}
                className="font-semibold underline cursor-pointer"
              >
                Retry
              </button>
            </div>
          ) : listings.length === 0 ? (
            <div className="rounded-[14px] bg-[var(--bg)] border border-[var(--line)] p-8 text-center space-y-2">
              <Store className="w-6 h-6 mx-auto text-[var(--fg3)]" />
              <p className="text-[15px] font-semibold text-[var(--fg)]">No matching personas</p>
              <p className="text-[13px] text-[var(--fg2)]">
                Try another category or clear your search filter.
              </p>
            </div>
          ) : (
            <>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {listings.map((item) => {
                  const badge = formatInstallBadge(item.installs);
                  const isInstalling = installingId === item.id;
                  return (
                    <article
                      key={item.id}
                      className="rounded-[14px] bg-[var(--bg)] border border-[var(--line)] p-4 flex flex-col justify-between gap-3"
                    >
                      <div className="space-y-2.5">
                        <div className="flex items-start justify-between gap-3">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <Avatar
                              name={item.aiName}
                              isAi
                              pattern={nameToPattern(item.aiName)}
                              size="sm"
                            />
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <h3 className="text-[15px] font-semibold text-[var(--fg)] truncate">
                                  {item.aiName}
                                </h3>
                                <AiTag size="xs" />
                                {item.official && (
                                  <span className="px-1.5 py-0.5 rounded-[5px] bg-[var(--accent-soft)] text-[var(--accent)] text-[10.5px] font-semibold">
                                    Official
                                  </span>
                                )}
                              </div>
                              <p className="text-[12px] text-[var(--fg2)] truncate">
                                By {item.creatorName} · {item.tag}
                              </p>
                            </div>
                          </div>

                          <button
                            type="button"
                            disabled={Boolean(installingId)}
                            onClick={() => void handleInstall(item)}
                            className="inline-flex items-center gap-1 px-3 h-8 rounded-[9px] bg-[var(--accent)] text-white text-[12.5px] font-semibold hover:opacity-90 disabled:opacity-50 shrink-0 cursor-pointer"
                          >
                            <Plus className="w-3.5 h-3.5" />
                            <span>{isInstalling ? 'Adding…' : 'Add'}</span>
                          </button>
                        </div>

                        <p className="text-[13.5px] text-[var(--fg)] leading-relaxed">
                          {item.about}
                        </p>
                      </div>

                      <div className="pt-2 border-t border-[var(--line)]/70 flex items-center justify-between gap-2 text-[11.5px] text-[var(--fg3)]">
                        <span className="font-medium text-[var(--fg2)]">
                          {badge} · v{item.version}
                        </span>
                        <div className="flex items-center gap-2.5">
                          <span>
                            {item.official ? 'Works on HAI Platform' : 'Uses your own key'}
                          </span>
                          {onReportListing && !item.official && (
                            <button
                              type="button"
                              onClick={() => onReportListing(item)}
                              aria-label={`Report ${item.aiName}`}
                              title="Report listing"
                              className="inline-flex items-center gap-1 text-[var(--fg3)] hover:text-[var(--danger)] transition-colors cursor-pointer"
                            >
                              <Flag className="w-3 h-3" />
                              <span>Report</span>
                            </button>
                          )}
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>

              {hasMore && nextCursor && (
                <div className="flex justify-center pt-1">
                  <button
                    type="button"
                    disabled={loadingMore}
                    onClick={() => void loadBrowse(nextCursor)}
                    className="px-4 h-9 rounded-[10px] bg-[var(--bg)] border border-[var(--line)] text-[13px] font-semibold text-[var(--fg)] hover:bg-[var(--fill)] disabled:opacity-50 cursor-pointer"
                  >
                    {loadingMore ? 'Loading…' : 'Load more'}
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* MY LISTINGS TAB */}
      {tab === 'mine' && (
        <div className="space-y-3">
          {userPlan === 'free' && (
            <div className="rounded-[12px] bg-[var(--warn-soft)] px-4 py-3 flex items-center justify-between gap-3 text-[13px] text-[var(--warn)]">
              <span>Publishing personas to the Marketplace requires Plus.</span>
              <button
                type="button"
                onClick={onOpenPlans}
                className="font-semibold underline shrink-0 cursor-pointer"
              >
                See plans
              </button>
            </div>
          )}

          <div className="rounded-[14px] bg-[var(--bg)] border border-[var(--line)] overflow-hidden">
            <div className="px-4 py-2.5 border-b border-[var(--line)] flex items-center justify-between gap-2 text-[12px] text-[var(--fg2)]">
              <span className="font-semibold">
                Your listings ({activeCount}/{maxListings} live or pending)
              </span>
              <span>Installed copies keep working if unpublished</span>
            </div>

            {myListings.length === 0 ? (
              <div className="p-8 text-center space-y-2">
                <p className="text-[14.5px] font-semibold text-[var(--fg)]">
                  You haven&apos;t published any personas yet
                </p>
                <p className="text-[13px] text-[var(--fg2)] max-w-[380px] mx-auto">
                  Share one of your AI personas so others can copy it onto their own key and limits.
                </p>
              </div>
            ) : (
              <div className="divide-y divide-[var(--line)]/70">
                {myListings.map((item) => (
                  <div
                    key={item.id}
                    className="px-4 py-3.5 flex items-center justify-between gap-3 flex-wrap"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-[14.5px] font-semibold text-[var(--fg)]">
                          {item.aiName}
                        </span>
                        <span className="text-[11.5px] text-[var(--fg2)]">
                          v{item.version} · {item.tag} · {formatInstallBadge(item.installs)}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded-[6px] text-[11px] font-semibold ${
                            item.status === 'live'
                              ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                              : item.status === 'pending'
                                ? 'bg-[var(--warn-soft)] text-[var(--warn)]'
                                : 'bg-[var(--fill)] text-[var(--fg3)]'
                          }`}
                        >
                          {item.status === 'live'
                            ? 'Live'
                            : item.status === 'pending'
                              ? 'Pending review'
                              : item.removedBy === 'admin'
                                ? 'Removed by admin'
                                : 'Unpublished'}
                        </span>
                      </div>
                      <p className="text-[12.5px] text-[var(--fg2)]">{item.about}</p>
                    </div>

                    {item.status !== 'removed' && (
                      <div className="flex items-center gap-2 shrink-0">
                        {item.sourceAiId && (
                          <button
                            type="button"
                            onClick={() => {
                              setPublishAiId(item.sourceAiId ?? null);
                              setPublishOpen(true);
                            }}
                            className="px-3 h-8 rounded-[8px] bg-[var(--fill)] text-[12px] font-semibold text-[var(--fg)] hover:opacity-90 cursor-pointer"
                          >
                            Publish v{item.version + 1}
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={unpublishingId === item.id}
                          onClick={() => void handleUnpublish(item.id)}
                          className="px-3 h-8 rounded-[8px] border border-[var(--line)] text-[12px] font-semibold text-[var(--danger)] hover:bg-[var(--danger-soft)] disabled:opacity-50 cursor-pointer"
                        >
                          {unpublishingId === item.id ? 'Removing…' : 'Unpublish'}
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Publish Sheet */}
      <PublishMarketSheet
        open={publishOpen}
        myAis={myAis}
        initialAiId={publishAiId}
        userPlan={userPlan}
        publishConfirmed={publishConfirmed}
        activeListingsCount={activeCount}
        maxListings={maxListings}
        onClose={() => setPublishOpen(false)}
        onOpenPlans={onOpenPlans}
        onPublish={handlePublishSubmit}
      />

      {/* Post-install Key & Model Setup Step (ai-create key/model step) */}
      <MarketInstallKeyStepSheet
        open={Boolean(keySetupTarget)}
        ai={keySetupTarget?.ai ?? null}
        suggestedModelNote={keySetupTarget?.suggestedModelNote}
        availableKeys={availableKeys}
        onClose={() => setKeySetupTarget(null)}
        onSaveKeyAndModel={onUpdateAi}
        onOpenAddKey={onOpenAddKey}
        onOpenAiChat={onOpenAiChat}
      />
    </div>
  );
};
