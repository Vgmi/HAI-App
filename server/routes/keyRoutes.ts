import crypto from 'node:crypto';
import express, { type NextFunction, type Response } from 'express';
import { Timestamp } from 'firebase-admin/firestore';
import { KEY_ENCRYPTION_SECRET_NAME, MAX_KEYS_PER_USER } from '../../src/config';
import type {
  AddKeyResponse,
  AiPrivateDoc,
  AuditDoc,
  KeyMetaDoc,
  KeyMetaItem,
  KeyProvider,
  ListKeysResponse,
  ProviderKeyDoc,
  RemoveKeyResponse,
  ReplaceKeyResponse,
} from '../../src/types';
import { requireAuth, type AuthenticatedRequest } from '../lib/auth';
import { isValidEntityId } from '../lib/chatValidation';
import { encryptText, type CryptoEnv } from '../lib/crypto';
import { AppError } from '../lib/errors';
import { db } from '../lib/firebaseAdmin';
import { testProviderKeyLive } from '../lib/gateway';
import {
  addKeyRequestSchema,
  keyProviderSchema,
  replaceKeyRequestSchema,
  sanitizeErrorMessage,
  serializeKeyMeta,
  validateProviderKeyFormat,
} from '../lib/keys';

export type VerifyKeyLiveFn = (params: {
  provider: KeyProvider;
  apiKey: string;
}) => Promise<unknown>;

export interface KeyStore {
  listKeys(params: { uid: string }): Promise<ListKeysResponse>;

  addKey(params: {
    uid: string;
    provider: KeyProvider;
    apiKey: string;
    nowMs: number;
    env?: CryptoEnv;
  }): Promise<AddKeyResponse>;

  replaceKey(params: {
    uid: string;
    keyId: string;
    apiKey: string;
    nowMs: number;
    env?: CryptoEnv;
    verifyKeyLive?: VerifyKeyLiveFn;
  }): Promise<ReplaceKeyResponse>;

  removeKey(params: {
    uid: string;
    keyId: string;
    nowMs: number;
  }): Promise<RemoveKeyResponse>;
}

function makeEntityId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(8).toString('hex')}`;
}

function toTimestampMs(ts: unknown): number {
  if (!ts) return 0;
  if (typeof ts === 'number') return ts;
  if (typeof ts === 'string') {
    const parsed = Date.parse(ts);
    return Number.isNaN(parsed) ? 0 : parsed;
  }
  const maybeObj = ts as { toMillis?: () => number; seconds?: number };
  if (typeof maybeObj.toMillis === 'function') return maybeObj.toMillis();
  if (typeof maybeObj.seconds === 'number') return maybeObj.seconds * 1000;
  return 0;
}

export const firestoreKeyStore: KeyStore = {
  async listKeys({ uid }) {
    const snap = await db.collection('key_meta').where('ownerId', '==', uid).get();
    const keys: KeyMetaItem[] = snap.docs
      .map((d) => serializeKeyMeta(d.id, d.data() as KeyMetaDoc))
      .filter((k) => k.status !== 'revoked')
      .sort((a, b) => toTimestampMs(b.addedAt) - toTimestampMs(a.addedAt));

    return { keys };
  },

  async addKey({ uid, provider, apiKey, nowMs, env }) {
    // Task 11 adds a live 5-token provider test call before saving; until then format-only validation.
    const check = validateProviderKeyFormat(provider, apiKey);
    if (!check.ok) {
      throw new AppError(check.code, check.message, 400);
    }

    // Encrypt with AES-256-GCM, fresh 12-byte IV, keyVersion 1 using KEY_ENCRYPTION_SECRET
    const encrypted = encryptText(check.key, KEY_ENCRYPTION_SECRET_NAME, env ?? process.env);

    const keyId = makeEntityId('key');
    const auditId = makeEntityId('aud');
    const nowTs = Timestamp.fromMillis(nowMs);

    const keyMetaDoc = await db.runTransaction(async (tx) => {
      const existingQuery = db.collection('key_meta').where('ownerId', '==', uid);
      const existingSnap = await tx.get(existingQuery);
      const activeCount = existingSnap.docs.filter(
        (d) => (d.data() as KeyMetaDoc).status !== 'revoked'
      ).length;

      if (activeCount >= MAX_KEYS_PER_USER) {
        throw new AppError(
          'key_limit',
          `You can store at most ${MAX_KEYS_PER_USER} provider keys.`,
          400
        );
      }

      const providerKeyDoc: ProviderKeyDoc = {
        ownerId: uid,
        provider,
        ciphertext: encrypted.ciphertext,
        iv: encrypted.iv,
        tag: encrypted.tag,
        keyVersion: encrypted.keyVersion,
        last4: check.last4,
        status: 'ok',
        addedAt: nowTs,
        updatedAt: nowTs,
      };

      const metaDoc: KeyMetaDoc = {
        ownerId: uid,
        provider,
        last4: check.last4,
        status: 'ok',
        usedByAiIds: [],
        addedAt: nowTs,
        lastError: null,
      };

      // Audit entry never stores any key text — only keyId, provider, and last4
      const auditDoc: AuditDoc = {
        uid,
        action: 'key_add',
        targetPath: `provider_keys/${keyId}`,
        meta: {
          keyId,
          provider,
          last4: check.last4,
        },
        createdAt: nowTs,
      };

      tx.set(db.collection('provider_keys').doc(keyId), providerKeyDoc);
      tx.set(db.collection('key_meta').doc(keyId), metaDoc);
      tx.set(db.collection('audit').doc(auditId), auditDoc);

      return metaDoc;
    });

    return {
      key: serializeKeyMeta(keyId, keyMetaDoc),
    };
  },

  async replaceKey({ uid, keyId, apiKey, nowMs, env, verifyKeyLive }) {
    const keyMetaRef = db.collection('key_meta').doc(keyId);
    const providerKeyRef = db.collection('provider_keys').doc(keyId);

    // Pre-check ownership & provider so we validate format before testing/encrypting
    const initialMetaSnap = await keyMetaRef.get();
    if (!initialMetaSnap.exists) {
      throw new AppError('not_found', 'Provider key not found.', 404);
    }
    const initialMeta = initialMetaSnap.data() as KeyMetaDoc;
    if (initialMeta.ownerId !== uid) {
      throw new AppError('forbidden', 'Only the owner may replace this key.', 403);
    }

    const parsedProvider = keyProviderSchema.safeParse(initialMeta.provider);
    if (!parsedProvider.success) {
      throw new AppError('invalid_provider', 'Stored key has an unsupported provider.', 400);
    }
    const provider = parsedProvider.data;

    const check = validateProviderKeyFormat(provider, apiKey);
    if (!check.ok) {
      throw new AppError(check.code, check.message, 400);
    }

    // Task 11: live 5-token test call before saving replacement key
    if (verifyKeyLive) {
      await verifyKeyLive({ provider, apiKey: check.key });
    }

    // Re-encrypt with a fresh 12-byte IV, keyVersion 1
    const encrypted = encryptText(check.key, KEY_ENCRYPTION_SECRET_NAME, env ?? process.env);

    const auditId = makeEntityId('aud');
    const nowTs = Timestamp.fromMillis(nowMs);

    const result = await db.runTransaction(async (tx) => {
      const [metaSnap, secretSnap, ownerPrivateSnap] = await Promise.all([
        tx.get(keyMetaRef),
        tx.get(providerKeyRef),
        tx.get(db.collection('ai_private').where('ownerId', '==', uid)),
      ]);

      if (!metaSnap.exists || !secretSnap.exists) {
        throw new AppError('not_found', 'Provider key not found.', 404);
      }

      const meta = metaSnap.data() as KeyMetaDoc;
      const secret = secretSnap.data() as ProviderKeyDoc;
      if (meta.ownerId !== uid || secret.ownerId !== uid) {
        throw new AppError('forbidden', 'Only the owner may replace this key.', 403);
      }

      const matchingAiDocs = ownerPrivateSnap.docs.filter(
        (d) => (d.data() as AiPrivateDoc).keyId === keyId
      );
      const clearedAiIds = matchingAiDocs.map((d) => d.id);

      const updatedMeta: KeyMetaDoc = {
        ...meta,
        provider,
        last4: check.last4,
        status: 'ok',
        lastError: null,
        usedByAiIds: clearedAiIds,
        breakerFailures: 0,
        breakerWindowStartMs: null,
        breakerUntilMs: null,
      };

      tx.update(providerKeyRef, {
        ciphertext: encrypted.ciphertext,
        iv: encrypted.iv,
        tag: encrypted.tag,
        keyVersion: encrypted.keyVersion,
        last4: check.last4,
        status: 'ok',
        updatedAt: nowTs,
      });

      tx.set(keyMetaRef, updatedMeta);

      // Clear error and set status 'ok' on every AI using this key
      for (const aiDocSnap of matchingAiDocs) {
        tx.update(aiDocSnap.ref, {
          status: 'ok',
          error: null,
          errorDetail: null,
        });
      }

      // Audit entry never stores any key text
      const auditDoc: AuditDoc = {
        uid,
        action: 'key_replace',
        targetPath: `provider_keys/${keyId}`,
        meta: {
          keyId,
          provider,
          last4: check.last4,
          clearedAiCount: clearedAiIds.length,
        },
        createdAt: nowTs,
      };
      tx.set(db.collection('audit').doc(auditId), auditDoc);

      return { updatedMeta, clearedAiIds };
    });

    return {
      key: serializeKeyMeta(keyId, result.updatedMeta),
      clearedAiIds: result.clearedAiIds,
    };
  },

  async removeKey({ uid, keyId, nowMs }) {
    const keyMetaRef = db.collection('key_meta').doc(keyId);
    const providerKeyRef = db.collection('provider_keys').doc(keyId);
    const auditId = makeEntityId('aud');
    const nowTs = Timestamp.fromMillis(nowMs);

    const affectedAiIds = await db.runTransaction(async (tx) => {
      const [metaSnap, secretSnap, ownerPrivateSnap] = await Promise.all([
        tx.get(keyMetaRef),
        tx.get(providerKeyRef),
        tx.get(db.collection('ai_private').where('ownerId', '==', uid)),
      ]);

      if (!metaSnap.exists) {
        throw new AppError('not_found', 'Provider key not found.', 404);
      }

      const meta = metaSnap.data() as KeyMetaDoc;
      if (meta.ownerId !== uid) {
        throw new AppError('forbidden', 'Only the owner may remove this key.', 403);
      }

      const matchingAiDocs = ownerPrivateSnap.docs.filter(
        (d) => (d.data() as AiPrivateDoc).keyId === keyId
      );
      const ids = matchingAiDocs.map((d) => d.id);

      // Delete both encrypted key and metadata
      if (secretSnap.exists) {
        tx.delete(providerKeyRef);
      }
      tx.delete(keyMetaRef);

      // Leave every AI using this key in error 'No key'
      for (const aiDocSnap of matchingAiDocs) {
        tx.update(aiDocSnap.ref, {
          keyId: null,
          status: 'error',
          error: 'No key',
        });
      }

      // Audit entry never stores any key text
      const auditDoc: AuditDoc = {
        uid,
        action: 'key_remove',
        targetPath: `provider_keys/${keyId}`,
        meta: {
          keyId,
          provider: meta.provider,
          last4: meta.last4,
          affectedAiCount: ids.length,
        },
        createdAt: nowTs,
      };
      tx.set(db.collection('audit').doc(auditId), auditDoc);

      return ids;
    });

    return {
      keyId,
      affectedAiIds,
    };
  },
};

export interface KeyRouterDeps {
  store?: KeyStore;
  authMiddleware?: express.RequestHandler;
  nowFn?: () => number;
  env?: CryptoEnv;
  verifyKeyLive?: VerifyKeyLiveFn;
}

function forwardSafeKeyError(err: unknown, rawApiKey: unknown, next: NextFunction): void {
  const secretStr = typeof rawApiKey === 'string' ? rawApiKey : undefined;
  if (err instanceof AppError) {
    const safeMsg = sanitizeErrorMessage(err.message, secretStr);
    if (safeMsg !== err.message) {
      next(new AppError(err.code, safeMsg, err.status));
      return;
    }
    next(err);
    return;
  }
  const safeMsg = sanitizeErrorMessage(
    err instanceof Error ? err.message : 'Key operation failed.',
    secretStr
  );
  next(new AppError('internal_error', safeMsg, 500));
}

export function createKeyRouter(deps: KeyRouterDeps = {}): express.Router {
  const store = deps.store ?? firestoreKeyStore;
  const authMw = deps.authMiddleware ?? requireAuth;
  const nowFn = deps.nowFn ?? (() => Date.now());
  const verifyKeyLive: VerifyKeyLiveFn =
    deps.verifyKeyLive ??
    ((params) => testProviderKeyLive({ provider: params.provider, apiKey: params.apiKey }));
  const router = express.Router();

  // List caller's key_meta documents (never ciphertext or raw key)
  router.get('/keys', authMw, async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const data = await store.listKeys({ uid: req.user!.uid });
      res.json({ ok: true, data });
    } catch (err) {
      next(err);
    }
  });

  // Add a new provider key (format check + 5-token live gateway test -> encrypt into provider_keys)
  router.post('/keys', authMw, async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    const rawKey = (req.body as { apiKey?: unknown } | undefined)?.apiKey;
    try {
      const parsed = addKeyRequestSchema.safeParse(req.body);
      if (!parsed.success) {
        const issue = parsed.error.issues[0];
        const isProviderIssue = issue?.path?.[0] === 'provider';
        throw new AppError(
          isProviderIssue ? 'invalid_provider' : 'invalid_key_format',
          isProviderIssue
            ? 'Provider must be openai, anthropic, or google.'
            : 'Provide a valid provider and API key.',
          400
        );
      }

      const formatCheck = validateProviderKeyFormat(parsed.data.provider, parsed.data.apiKey);
      if (!formatCheck.ok) {
        throw new AppError(formatCheck.code, formatCheck.message, 400);
      }

      // Task 11: live 5-token test call before saving; returns 'provider_auth' if key is refused
      await verifyKeyLive({
        provider: parsed.data.provider,
        apiKey: formatCheck.key,
      });

      const data = await store.addKey({
        uid: req.user!.uid,
        provider: parsed.data.provider,
        apiKey: formatCheck.key,
        nowMs: nowFn(),
        env: deps.env,
      });

      res.status(201).json({ ok: true, data });
    } catch (err) {
      forwardSafeKeyError(err, rawKey, next);
    }
  });

  // Replace an existing provider key (owner only; live 5-token test; clears errors on all AIs using it)
  router.post(
    '/keys/:id/replace',
    authMw,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      const rawKey = (req.body as { apiKey?: unknown } | undefined)?.apiKey;
      try {
        const keyId = String(req.params.id || '');
        if (!isValidEntityId(keyId)) {
          throw new AppError('validation_error', 'Invalid key id.', 400);
        }

        const parsed = replaceKeyRequestSchema.safeParse(req.body);
        if (!parsed.success) {
          throw new AppError('invalid_key_format', 'Provide a valid replacement API key.', 400);
        }

        const data = await store.replaceKey({
          uid: req.user!.uid,
          keyId,
          apiKey: parsed.data.apiKey,
          nowMs: nowFn(),
          env: deps.env,
          verifyKeyLive,
        });

        res.json({ ok: true, data });
      } catch (err) {
        forwardSafeKeyError(err, rawKey, next);
      }
    }
  );

  // Remove a provider key (owner only; leaves affected AIs in error 'No key')
  router.post(
    '/keys/:id/remove',
    authMw,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const keyId = String(req.params.id || '');
        if (!isValidEntityId(keyId)) {
          throw new AppError('validation_error', 'Invalid key id.', 400);
        }

        const data = await store.removeKey({
          uid: req.user!.uid,
          keyId,
          nowMs: nowFn(),
        });

        res.json({ ok: true, data });
      } catch (err) {
        next(err);
      }
    }
  );

  return router;
}
