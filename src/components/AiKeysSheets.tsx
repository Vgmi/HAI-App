import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  KeyRound,
  Lock,
  Plus,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';
import { KEY_PROVIDERS, MAX_KEYS_PER_USER } from '../config';
import type { AIMember, KeyMetaItem, KeyProvider } from '../types';

export const KEY_PROVIDER_META: Record<
  KeyProvider,
  { label: string; placeholder: string; hint: string }
> = {
  openai: {
    label: 'OpenAI',
    placeholder: 'sk-...',
    hint: 'Starts with sk- (letters, numbers, hyphens, or underscores, no spaces).',
  },
  anthropic: {
    label: 'Anthropic',
    placeholder: 'sk-ant-...',
    hint: 'Starts with sk-ant- (letters, numbers, hyphens, or underscores, no spaces).',
  },
  google: {
    label: 'Google Gemini',
    placeholder: 'AIza...',
    hint: 'Starts with AIza (at least 32 characters, no spaces).',
  },
};

export function validateKeyFormatClient(
  provider: KeyProvider,
  rawKey: string
): string | null {
  if (!rawKey || rawKey.trim() !== rawKey || /\s/.test(rawKey)) {
    return 'API key cannot be empty or contain spaces.';
  }
  if (provider === 'openai' && !/^sk-[A-Za-z0-9_-]{16,240}$/.test(rawKey)) {
    return KEY_PROVIDER_META.openai.hint;
  }
  if (provider === 'anthropic' && !/^sk-ant-[A-Za-z0-9_-]{16,240}$/.test(rawKey)) {
    return KEY_PROVIDER_META.anthropic.hint;
  }
  if (provider === 'google' && !/^AIza[A-Za-z0-9_-]{28,120}$/.test(rawKey)) {
    return KEY_PROVIDER_META.google.hint;
  }
  return null;
}

function providerLabel(provider: string): string {
  if (provider === 'openai') return 'OpenAI';
  if (provider === 'anthropic') return 'Anthropic';
  if (provider === 'google') return 'Google Gemini';
  return provider;
}

/* ============================================================================
 * 1. Add Key Sheet (Task 10)
 *    Provider choice + password-type field that is cleared immediately after saving.
 * ============================================================================ */

export const AddKeySheet: React.FC<{
  open: boolean;
  defaultProvider?: KeyProvider;
  lockProvider?: boolean;
  keyCount?: number;
  busy?: boolean;
  onClose: () => void;
  onSaveKey: (payload: {
    provider: KeyProvider;
    apiKey: string;
  }) => Promise<{ ok: boolean; error?: string; key?: KeyMetaItem }>;
}> = ({
  open,
  defaultProvider = 'openai',
  lockProvider = false,
  keyCount = 0,
  busy = false,
  onClose,
  onSaveKey,
}) => {
  const [provider, setProvider] = useState<KeyProvider>(defaultProvider);
  const [apiKey, setApiKey] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (open) {
      setProvider(defaultProvider);
      setApiKey('');
      setError(null);
      setSubmitting(false);
    } else {
      setApiKey('');
      setError(null);
    }
  }, [open, defaultProvider]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setApiKey('');
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const atLimit = keyCount >= MAX_KEYS_PER_USER;
  const meta = KEY_PROVIDER_META[provider];

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (atLimit) {
      setError(`You can store at most ${MAX_KEYS_PER_USER} provider keys.`);
      return;
    }
    const formatErr = validateKeyFormatClient(provider, apiKey);
    if (formatErr) {
      setError(formatErr);
      return;
    }

    setError(null);
    setSubmitting(true);
    const keyToSubmit = apiKey;
    try {
      const res = await onSaveKey({ provider, apiKey: keyToSubmit });
      if (res.ok) {
        // Clear password field immediately after saving
        setApiKey('');
        setError(null);
        onClose();
      } else {
        setError(res.error || 'Could not save provider key.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Add provider key"
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/45 p-0 sm:p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) {
          setApiKey('');
          onClose();
        }
      }}
    >
      <div className="w-full sm:max-w-[460px] rounded-t-[18px] sm:rounded-[18px] bg-[var(--bg)] border border-[var(--line)] shadow-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-[var(--line)] flex items-start justify-between gap-3">
          <div>
            <h2 className="text-[16px] font-semibold text-[var(--fg)]">Add provider key</h2>
            <p className="text-[12.5px] text-[var(--fg2)] mt-0.5">
              Encrypted on the server with AES-256-GCM. Only the last 4 characters are ever shown.
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              setApiKey('');
              onClose();
            }}
            aria-label="Close"
            className="w-8 h-8 rounded-[8px] flex items-center justify-center text-[var(--fg2)] hover:bg-[var(--fill)] cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          {atLimit && (
            <div
              role="alert"
              className="rounded-[10px] bg-[var(--warn-soft)] px-3.5 py-2.5 text-[12.5px] text-[var(--warn)] font-medium"
            >
              You already have {MAX_KEYS_PER_USER} keys stored. Remove an unused key before adding
              another.
            </div>
          )}

          <div>
            <label className="block text-[12px] font-medium text-[var(--fg2)] mb-1.5">
              Provider
            </label>
            <div className="grid grid-cols-3 gap-2">
              {KEY_PROVIDERS.map((prov) => {
                const selected = provider === prov;
                return (
                  <button
                    key={prov}
                    type="button"
                    disabled={lockProvider && prov !== defaultProvider}
                    onClick={() => {
                      setProvider(prov);
                      setError(null);
                    }}
                    className={`h-10 px-2.5 rounded-[10px] text-[13px] font-medium border transition-colors ${
                      selected
                        ? 'bg-[var(--ink)] text-[var(--ink-fg)] border-[var(--ink)]'
                        : 'bg-[var(--fill)] text-[var(--fg)] border-transparent hover:border-[var(--line)]'
                    } disabled:opacity-45 cursor-pointer`}
                  >
                    {KEY_PROVIDER_META[prov].label.replace(' Gemini', '')}
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <label
              htmlFor="add-key-secret-input"
              className="flex items-center gap-1.5 text-[12px] font-medium text-[var(--fg2)] mb-1.5"
            >
              <Lock className="w-3.5 h-3.5" />
              <span>{meta.label} API key</span>
            </label>
            <input
              id="add-key-secret-input"
              type="password"
              required
              autoComplete="off"
              spellCheck={false}
              value={apiKey}
              onChange={(e) => {
                setApiKey(e.target.value);
                if (error) setError(null);
              }}
              placeholder={meta.placeholder}
              className="w-full h-10 px-3 rounded-[10px] bg-[var(--fill)] text-[14px] text-[var(--fg)] font-mono focus:outline-none focus:ring-2 focus:ring-[var(--accent)]/40"
            />
            <p className="text-[11.5px] text-[var(--fg3)] mt-1.5">{meta.hint}</p>
          </div>

          {error && (
            <p
              role="alert"
              className="rounded-[10px] bg-[var(--danger-soft)] px-3 py-2 text-[12.5px] text-[var(--danger)] font-medium"
            >
              {error}
            </p>
          )}

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => {
                setApiKey('');
                onClose();
              }}
              className="h-10 px-4 rounded-[10px] text-[13.5px] font-medium text-[var(--fg2)] hover:bg-[var(--fill)] cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy || submitting || atLimit || !apiKey}
              className="h-10 px-4 rounded-[10px] bg-[var(--accent)] text-white text-[13.5px] font-semibold hover:opacity-90 disabled:opacity-50 cursor-pointer"
            >
              {busy || submitting ? 'Saving…' : 'Save key'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

/* ============================================================================
 * 2. Replace Key Sheet (Task 10)
 *    Replaces an existing key in place and clears errors on every AI using it.
 * ============================================================================ */

export const ReplaceKeySheet: React.FC<{
  keyMeta: KeyMetaItem | null;
  affectedAiNames?: string[];
  busy?: boolean;
  onClose: () => void;
  onReplaceKey: (
    keyId: string,
    apiKey: string
  ) => Promise<{ ok: boolean; error?: string }>;
}> = ({ keyMeta, affectedAiNames = [], busy = false, onClose, onReplaceKey }) => {
  const [apiKey, setApiKey] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    setApiKey('');
    setError(null);
    setSubmitting(false);
  }, [keyMeta?.id]);

  useEffect(() => {
    if (!keyMeta) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setApiKey('');
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [keyMeta, onClose]);

  if (!keyMeta) return null;

  const provider = (
    keyMeta.provider === 'openai' ||
    keyMeta.provider === 'anthropic' ||
    keyMeta.provider === 'google'
      ? keyMeta.provider
      : 'openai'
  ) as KeyProvider;
  const meta = KEY_PROVIDER_META[provider];

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const formatErr = validateKeyFormatClient(provider, apiKey);
    if (formatErr) {
      setError(formatErr);
      return;
    }

    setError(null);
    setSubmitting(true);
    const keyToSubmit = apiKey;
    try {
      const res = await onReplaceKey(keyMeta.id, keyToSubmit);
      if (res.ok) {
        setApiKey('');
        setError(null);
        onClose();
      } else {
        setError(res.error || 'Could not replace provider key.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Replace provider key"
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/45 p-0 sm:p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) {
          setApiKey('');
          onClose();
        }
      }}
    >
      <div className="w-full sm:max-w-[460px] rounded-t-[18px] sm:rounded-[18px] bg-[var(--bg)] border border-[var(--line)] shadow-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-[var(--line)] flex items-start justify-between gap-3">
          <div>
            <h2 className="text-[16px] font-semibold text-[var(--fg)]">
              Replace {meta.label} key (••••{keyMeta.last4})
            </h2>
            <p className="text-[12.5px] text-[var(--fg2)] mt-0.5">
              Re-encrypts with a fresh IV and clears key errors on every AI using this key.
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              setApiKey('');
              onClose();
            }}
            aria-label="Close"
            className="w-8 h-8 rounded-[8px] flex items-center justify-center text-[var(--fg2)] hover:bg-[var(--fill)] cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          {affectedAiNames.length > 0 && (
            <div className="rounded-[10px] bg-[var(--fill)]/75 px-3.5 py-2.5 text-[12.5px] text-[var(--fg2)]">
              Clears key errors on:{' '}
              <span className="font-medium text-[var(--fg)]">{affectedAiNames.join(', ')}</span>
            </div>
          )}

          <div>
            <label
              htmlFor="replace-key-secret-input"
              className="flex items-center gap-1.5 text-[12px] font-medium text-[var(--fg2)] mb-1.5"
            >
              <Lock className="w-3.5 h-3.5" />
              <span>New {meta.label} API key</span>
            </label>
            <input
              id="replace-key-secret-input"
              type="password"
              required
              autoComplete="off"
              spellCheck={false}
              value={apiKey}
              onChange={(e) => {
                setApiKey(e.target.value);
                if (error) setError(null);
              }}
              placeholder={meta.placeholder}
              className="w-full h-10 px-3 rounded-[10px] bg-[var(--fill)] text-[14px] text-[var(--fg)] font-mono focus:outline-none focus:ring-2 focus:ring-[var(--accent)]/40"
            />
            <p className="text-[11.5px] text-[var(--fg3)] mt-1.5">{meta.hint}</p>
          </div>

          {error && (
            <p
              role="alert"
              className="rounded-[10px] bg-[var(--danger-soft)] px-3 py-2 text-[12.5px] text-[var(--danger)] font-medium"
            >
              {error}
            </p>
          )}

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => {
                setApiKey('');
                onClose();
              }}
              className="h-10 px-4 rounded-[10px] text-[13.5px] font-medium text-[var(--fg2)] hover:bg-[var(--fill)] cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy || submitting || !apiKey}
              className="h-10 px-4 rounded-[10px] bg-[var(--accent)] text-white text-[13.5px] font-semibold hover:opacity-90 disabled:opacity-50 cursor-pointer"
            >
              {busy || submitting ? 'Replacing…' : 'Replace key'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

/* ============================================================================
 * 3. AI Keys Screen (ai-keys)
 * ============================================================================ */

export const AiKeysScreen: React.FC<{
  keys: KeyMetaItem[];
  ais: AIMember[];
  busy?: boolean;
  onBack: () => void;
  onOpenAddKey: (defaultProvider?: KeyProvider) => void;
  onReplaceKey: (keyId: string, apiKey: string) => Promise<{ ok: boolean; error?: string }>;
  onRemoveKey: (keyId: string) => Promise<{ ok: boolean; error?: string }>;
}> = ({ keys, ais, busy = false, onBack, onOpenAddKey, onReplaceKey, onRemoveKey }) => {
  const [replacingKey, setReplacingKey] = useState<KeyMetaItem | null>(null);
  const [confirmRemoveId, setConfirmRemoveId] = useState<string | null>(null);
  const [removingId, setRemovingId] = useState<string | null>(null);

  const aiById = useMemo(() => {
    const map = new Map<string, AIMember>();
    for (const ai of ais) {
      map.set(ai.id, ai);
    }
    return map;
  }, [ais]);

  const getLinkedAiNames = (k: KeyMetaItem): string[] => {
    const names = new Set<string>();
    for (const id of k.usedByAiIds || []) {
      const found = aiById.get(id);
      if (found) names.add(found.name);
    }
    for (const ai of ais) {
      if (ai.keyId === k.id) names.add(ai.name);
    }
    return Array.from(names);
  };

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
          disabled={keys.length >= MAX_KEYS_PER_USER}
          onClick={() => onOpenAddKey()}
          className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-[9px] bg-[var(--ink)] text-[var(--ink-fg)] text-[13px] font-semibold hover:opacity-90 disabled:opacity-50 cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          <span>Add key</span>
        </button>
      </div>

      <div>
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <h1 className="text-[22px] font-bold text-[var(--fg)] tracking-tight">Provider keys</h1>
          <span className="text-[12.5px] text-[var(--fg2)] tabular-nums">
            {keys.length} of {MAX_KEYS_PER_USER} keys
          </span>
        </div>
        <p className="text-[13.5px] text-[var(--fg2)] mt-0.5">
          Bring your own OpenAI, Anthropic, or Google Gemini keys. Keys are encrypted at rest on the
          server and never sent back to any client.
        </p>
      </div>

      {keys.length === 0 ? (
        <div className="rounded-[14px] bg-[var(--bg)] border border-[var(--line)] p-6 text-center space-y-3">
          <div className="w-10 h-10 rounded-full bg-[var(--fill)] flex items-center justify-center mx-auto text-[var(--fg2)]">
            <KeyRound className="w-5 h-5" />
          </div>
          <div>
            <p className="text-[15px] font-semibold text-[var(--fg)]">No personal keys yet</p>
            <p className="text-[13px] text-[var(--fg2)] mt-1 max-w-[44ch] mx-auto">
              AIs on HAI Platform need no key. Add an OpenAI, Anthropic, or Google Gemini key to run
              models under your own provider account.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onOpenAddKey()}
            className="inline-flex items-center gap-1.5 h-9 px-4 rounded-[9px] bg-[var(--accent)] text-white text-[13px] font-semibold hover:opacity-90 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>Add key</span>
          </button>
        </div>
      ) : (
        <div className="space-y-3">
          {keys.map((k) => {
            const linkedNames = getLinkedAiNames(k);
            const isOk = k.status === 'ok' || k.status === 'active';
            const confirming = confirmRemoveId === k.id;
            return (
              <div
                key={k.id}
                className="rounded-[14px] bg-[var(--bg)] border border-[var(--line)] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3.5"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-[15px] font-semibold text-[var(--fg)]">
                      {providerLabel(k.provider)}
                    </span>
                    <span className="font-mono text-[13px] text-[var(--fg2)]">
                      ••••{k.last4}
                    </span>
                    {isOk ? (
                      <span className="inline-flex items-center gap-1 text-[12px] font-medium text-emerald-600 dark:text-emerald-400">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>OK</span>
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-[12px] font-medium text-[var(--danger)]">
                        <AlertCircle className="w-3.5 h-3.5" />
                        <span>{k.lastError || 'Needs replacement'}</span>
                      </span>
                    )}
                  </div>

                  <p className="text-[12.5px] text-[var(--fg2)]">
                    {linkedNames.length > 0
                      ? `Used by ${linkedNames.join(', ')}`
                      : 'Not linked to any AI yet'}
                  </p>
                </div>

                <div className="flex items-center gap-2 flex-wrap shrink-0">
                  <button
                    type="button"
                    onClick={() => setReplacingKey(k)}
                    className="inline-flex items-center gap-1.5 h-8.5 px-3 rounded-[9px] bg-[var(--fill)] text-[var(--fg)] text-[12.5px] font-medium hover:opacity-85 cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>Replace key</span>
                  </button>

                  {!confirming ? (
                    <button
                      type="button"
                      onClick={() => setConfirmRemoveId(k.id)}
                      className="inline-flex items-center gap-1 h-8.5 px-3 rounded-[9px] text-[var(--danger)] hover:bg-[var(--danger-soft)] text-[12.5px] font-medium cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Remove</span>
                    </button>
                  ) : (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={busy || removingId === k.id}
                        onClick={async () => {
                          setRemovingId(k.id);
                          try {
                            await onRemoveKey(k.id);
                            setConfirmRemoveId(null);
                          } finally {
                            setRemovingId(null);
                          }
                        }}
                        className="h-8.5 px-3 rounded-[9px] bg-[var(--danger)] text-white text-[12.5px] font-semibold hover:opacity-90 disabled:opacity-50 cursor-pointer"
                      >
                        {removingId === k.id ? 'Removing…' : 'Confirm remove'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmRemoveId(null)}
                        className="h-8.5 px-2.5 rounded-[9px] text-[12.5px] text-[var(--fg2)] hover:bg-[var(--fill)] cursor-pointer"
                      >
                        Cancel
                      </button>
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      <ReplaceKeySheet
        keyMeta={replacingKey}
        affectedAiNames={replacingKey ? getLinkedAiNames(replacingKey) : []}
        busy={busy}
        onClose={() => setReplacingKey(null)}
        onReplaceKey={onReplaceKey}
      />
    </div>
  );
};
