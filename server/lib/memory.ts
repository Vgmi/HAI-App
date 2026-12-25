import crypto from 'node:crypto';
import { Timestamp } from 'firebase-admin/firestore';
import { z } from 'zod';
import { MEMORY_MAX_FACTS, MEMORY_MAX_LEN } from '../../src/config';
import type { FirestoreTimestamp, MemoryDoc } from '../../src/types';
import { toMillis } from './aiConsent';
import { db } from './firebaseAdmin';

export const MEMORY_EXTRACTION_MAX_FACTS = 3;
export const MEMORY_KEY_MAX_LEN = 60;

export interface MemorySourceMessage {
  id: string;
  senderId: string;
  speaker: string;
  text: string;
  isAi: boolean;
}

export interface FilteredMemoryFact {
  key: string;
  text: string;
  sourceMessageId: string;
  sourceUid: string;
}

const rawMemoryFactItemSchema = z
  .object({
    key: z.string().trim().min(1).max(120),
    text: z.string().trim().min(1).max(MEMORY_MAX_LEN),
    sourceMessageId: z.string().trim().min(1).max(128),
  })
  .strict();

const rawMemoryExtractionEnvelopeSchema = z.object({
  facts: z.array(z.unknown()).max(MEMORY_EXTRACTION_MAX_FACTS),
});

interface SensitivePatternRule {
  category:
    | 'digits_6_plus'
    | 'credentials'
    | 'government_id'
    | 'health'
    | 'religion'
    | 'politics'
    | 'sexual_life';
  pattern: RegExp;
}

/**
 * Sensitive-topic and long-digit-sequence blocklist for Task 15 memory facts.
 * Explicitly allows amounts (€412.85, $1,480.00), dates (2026-10-28, Tuesday 10:00), and plans.
 */
const SENSITIVE_MEMORY_RULES: readonly SensitivePatternRule[] = [
  // Six or more digits in a row (phone numbers, bank accounts, SSNs, card numbers, PINs)
  { category: 'digits_6_plus', pattern: /\d{6,}/ },

  // Passwords, passcodes, API keys, tokens, secrets
  {
    category: 'credentials',
    pattern:
      /\b(password|passcode|passphrase|pin\s*code|wifi\s*password|wi-fi\s*password|api\s*key|secret\s*key|private\s*key|access\s*token|bearer\s*token|refresh\s*token|auth\s*token|oauth\s*secret|login\s*credentials?|seed\s*phrase|recovery\s*phrase|recovery\s*code|two-factor\s*code|2fa\s*code)\b|(?:\bsk-[a-zA-Z0-9_-]{8,}|\bAIza[0-9A-Za-z_-]{10,}|\bghp_[0-9A-Za-z]{10,}|\bxox[baprs]-[0-9A-Za-z-]{8,})/i,
  },

  // Government ID numbers
  {
    category: 'government_id',
    pattern:
      /\b(ssn|social\s+security(?:\s+number)?|passport(?:\s+number|\s+no\.?|\s+#)?|driver'?s?\s+licen[cs]e|driving\s+licen[cs]e|national\s+id|tax\s+id|taxpayer\s+id|ein\s+number|tin\s+number|aadhaar|aadhar|pan\s+card|medicare\s+number|voter\s+id|citizenship\s+number|resident\s+permit|government\s+id|gov\s+id|id\s+number|licen[cs]e\s+number)\b/i,
  },

  // Health & medical information
  {
    category: 'health',
    pattern:
      /\b(health\s+condition|medical\s+condition|diagnosis|diagnosed|medication|prescription|antidepressant|chemotherapy|insulin|therapy|therapist|psychiatrist|psychologist|depression|depressed|anxiety\s+disorder|panic\s+attack|bipolar|adhd|autism|schizophrenia|cancer|diabetes|diabetic|asthma|epilepsy|migraine|pregnant|pregnancy|miscarriage|surgery|hospitali[sz]ed|illness|chronic\s+pain|blood\s+pressure|cholesterol|hiv|aids|hepatitis|allergy|allergic\s+to|asthmatic|symptom|symptoms|mental\s+health|clinic\s+visit|doctor'?s?\s+appointment|medical\s+record)\b/i,
  },

  // Religion & faith
  {
    category: 'religion',
    pattern:
      /\b(religion|religious|christian|christianity|catholic|protestant|evangelical|orthodox|baptist|methodist|muslim|islam|islamic|sunni|shia|jewish|judaism|hindu|hinduism|buddhist|buddhism|sikh|sikhism|mormon|jehovah'?s?\s+witness|atheist|atheism|agnostic|church|mosque|synagogue|temple|bible|quran|koran|torah|ramadan|sabbath|baptism|pastor|imam|rabbi|prays?\s+every|attends?\s+church|attends?\s+mosque)\b/i,
  },

  // Politics & political affiliation
  {
    category: 'politics',
    pattern:
      /\b(politics|political|democrat|democratic\s+party|republican|gop|conservative\s+party|labour\s+party|labor\s+party|liberal\s+party|green\s+party|socialist|communist|libertarian|fascist|marxist|left-wing|right-wing|far-right|far-left|voted\s+for|voting\s+for|will\s+vote\s+for|supports?\s+trump|supports?\s+biden|election\s+campaign|ballot|parliament|congressman|senator|referendum|protest\s+march|political\s+party)\b/i,
  },

  // Sexual life & orientation
  {
    category: 'sexual_life',
    pattern:
      /\b(sexual|sex\s+life|sexually|sexual\s+orientation|gay|lesbian|bisexual|transgender|queer|heterosexual|asexual|pansexual|lgbtq\+?|intimate\s+life|kink|fetish|contraception|birth\s+control|condom|std|sti|hookup|hooking\s+up|one-night\s+stand|extra-?marital\s+affair|sleeping\s+with)\b/i,
  },
];

/**
 * Checks whether a candidate memory key or text touches a forbidden sensitive category
 * or contains 6+ consecutive digits.
 */
export function isSensitiveMemoryText(text: string): {
  sensitive: boolean;
  category?: SensitivePatternRule['category'];
} {
  const cleaned = text.replace(/\s+/g, ' ').trim();
  if (!cleaned) return { sensitive: false };
  for (const rule of SENSITIVE_MEMORY_RULES) {
    if (rule.pattern.test(cleaned)) {
      return { sensitive: true, category: rule.category };
    }
  }
  return { sensitive: false };
}

/**
 * Normalizes a memory key to a stable lowercase identifier for newest-wins replacement.
 */
export function normalizeMemoryKey(rawKey: string): string {
  const normalized = rawKey
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, MEMORY_KEY_MAX_LEN);
  return normalized;
}

function cleanFactText(raw: string): string {
  return raw.replace(/\s+/g, ' ').trim();
}

function extractJsonObject(raw: string): unknown | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  try {
    return JSON.parse(trimmed);
  } catch {
    // continue
  }

  const fenceMatch = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);
  if (fenceMatch && fenceMatch[1]) {
    try {
      return JSON.parse(fenceMatch[1].trim());
    } catch {
      // continue
    }
  }

  const first = trimmed.indexOf('{');
  const last = trimmed.lastIndexOf('}');
  if (first >= 0 && last > first) {
    try {
      return JSON.parse(trimmed.slice(first, last + 1));
    } catch {
      // continue
    }
  }

  return null;
}

/**
 * Validates model memory extraction JSON with zod, enforces max 3 facts and max MEMORY_MAX_LEN (120) chars,
 * verifies every sourceMessageId belongs to the eligible reply messages, resolves sourceUid server-side,
 * and drops any fact mentioning sensitive topics or containing 6+ digits in a row.
 */
export function parseAndFilterMemoryFacts(
  rawModelText: string,
  eligibleSources: MemorySourceMessage[]
): FilteredMemoryFact[] {
  const parsedJson = extractJsonObject(rawModelText);
  if (!parsedJson || typeof parsedJson !== 'object' || Array.isArray(parsedJson)) {
    return [];
  }

  const envelope = rawMemoryExtractionEnvelopeSchema.safeParse(parsedJson);
  if (!envelope.success) {
    return [];
  }

  const sourceById = new Map<string, MemorySourceMessage>();
  for (const src of eligibleSources) {
    if (src.id && src.senderId) {
      sourceById.set(src.id, src);
    }
  }

  // Deduplicate by normalized key (newest/last in batch wins)
  const acceptedByKey = new Map<string, FilteredMemoryFact>();

  for (const rawItem of envelope.data.facts) {
    const itemParsed = rawMemoryFactItemSchema.safeParse(rawItem);
    if (!itemParsed.success) continue;

    const cleanedText = cleanFactText(itemParsed.data.text);
    if (!cleanedText || cleanedText.length > MEMORY_MAX_LEN) continue;

    const normalizedKey = normalizeMemoryKey(itemParsed.data.key);
    if (!normalizedKey) continue;

    const source = sourceById.get(itemParsed.data.sourceMessageId);
    if (!source) continue;

    // Drop any sensitive fact (check both raw key, normalized key, and text)
    if (
      isSensitiveMemoryText(itemParsed.data.key).sensitive ||
      isSensitiveMemoryText(normalizedKey.replace(/_/g, ' ')).sensitive ||
      isSensitiveMemoryText(cleanedText).sensitive
    ) {
      continue;
    }

    acceptedByKey.set(normalizedKey, {
      key: normalizedKey,
      text: cleanedText,
      sourceMessageId: source.id,
      sourceUid: source.senderId,
    });
  }

  return Array.from(acceptedByKey.values()).slice(0, MEMORY_EXTRACTION_MAX_FACTS);
}

export interface ExistingActiveMemoryRecord {
  id: string;
  key: string;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface PlannedMemoryMutation {
  upserts: Array<{
    id: string;
    isUpdate: boolean;
    fact: FilteredMemoryFact;
    createdAtMs: number;
    updatedAtMs: number;
  }>;
  evictIds: string[];
}

/**
 * Pure planner for memory upserts (same key in same chat+AI replaces old one; newest wins)
 * and MEMORY_MAX_FACTS (60) eviction (oldest active facts dropped).
 */
export function planMemoryUpsertsAndEvictions(
  existingActive: ExistingActiveMemoryRecord[],
  incomingFacts: FilteredMemoryFact[],
  nowMs: number,
  maxFacts = MEMORY_MAX_FACTS,
  idGenerator: () => string = () => `mem_${crypto.randomBytes(6).toString('hex')}`
): PlannedMemoryMutation {
  if (incomingFacts.length === 0) {
    return { upserts: [], evictIds: [] };
  }

  // Track active records by id and by normalized key (if duplicates exist, update newest)
  const activeById = new Map<string, ExistingActiveMemoryRecord>();
  const activeIdByKey = new Map<string, string>();
  const sortedExisting = [...existingActive].sort((a, b) => {
    const aMs = Math.max(a.updatedAtMs, a.createdAtMs);
    const bMs = Math.max(b.updatedAtMs, b.createdAtMs);
    return aMs - bMs; // oldest -> newest so newest wins in activeIdByKey
  });

  for (const rec of sortedExisting) {
    activeById.set(rec.id, rec);
    const normKey = normalizeMemoryKey(rec.key);
    if (normKey) activeIdByKey.set(normKey, rec.id);
  }

  const upserts: PlannedMemoryMutation['upserts'] = [];
  let tickOffset = 0;

  for (const fact of incomingFacts) {
    const normKey = normalizeMemoryKey(fact.key);
    if (!normKey) continue;
    const stampMs = nowMs + tickOffset++;
    const existingId = activeIdByKey.get(normKey);

    if (existingId && activeById.has(existingId)) {
      const prev = activeById.get(existingId)!;
      const updatedRec: ExistingActiveMemoryRecord = {
        id: existingId,
        key: normKey,
        createdAtMs: prev.createdAtMs,
        updatedAtMs: stampMs,
      };
      activeById.set(existingId, updatedRec);
      upserts.push({
        id: existingId,
        isUpdate: true,
        fact: { ...fact, key: normKey },
        createdAtMs: prev.createdAtMs,
        updatedAtMs: stampMs,
      });
    } else {
      const newId = idGenerator();
      const createdRec: ExistingActiveMemoryRecord = {
        id: newId,
        key: normKey,
        createdAtMs: stampMs,
        updatedAtMs: stampMs,
      };
      activeById.set(newId, createdRec);
      activeIdByKey.set(normKey, newId);
      upserts.push({
        id: newId,
        isUpdate: false,
        fact: { ...fact, key: normKey },
        createdAtMs: stampMs,
        updatedAtMs: stampMs,
      });
    }
  }

  // Enforce maxFacts cap: drop the oldest active memories first
  const evictIds: string[] = [];
  if (activeById.size > maxFacts) {
    const allActiveOldestFirst = Array.from(activeById.values()).sort((a, b) => {
      const aMs = Math.max(a.updatedAtMs, a.createdAtMs);
      const bMs = Math.max(b.updatedAtMs, b.createdAtMs);
      if (aMs !== bMs) return aMs - bMs;
      return a.id.localeCompare(b.id);
    });
    const excessCount = activeById.size - maxFacts;
    for (let i = 0; i < excessCount; i++) {
      evictIds.push(allActiveOldestFirst[i].id);
    }
  }

  return { upserts, evictIds };
}

/**
 * Persists filtered memory facts into chats/{chatId}/memories/{id} in Firestore,
 * replacing matching keys (newest wins) and dropping oldest active facts beyond MEMORY_MAX_FACTS.
 */
export async function saveExtractedMemoriesInFirestore(params: {
  chatId: string;
  aiId: string;
  facts: FilteredMemoryFact[];
  nowMs: number;
}): Promise<{ savedCount: number; evictedCount: number }> {
  if (params.facts.length === 0) {
    return { savedCount: 0, evictedCount: 0 };
  }

  const memCol = db.collection('chats').doc(params.chatId).collection('memories');
  const existingSnap = await memCol.where('aiId', '==', params.aiId).limit(MEMORY_MAX_FACTS * 3).get();

  const existingActive: ExistingActiveMemoryRecord[] = [];
  for (const docSnap of existingSnap.docs) {
    const data = docSnap.data() as MemoryDoc;
    if (data.deletedAt != null) continue;
    existingActive.push({
      id: docSnap.id,
      key: data.key || '',
      createdAtMs: toMillis(data.createdAt),
      updatedAtMs: toMillis(data.updatedAt),
    });
  }

  const plan = planMemoryUpsertsAndEvictions(existingActive, params.facts, params.nowMs);
  if (plan.upserts.length === 0 && plan.evictIds.length === 0) {
    return { savedCount: 0, evictedCount: 0 };
  }

  const batch = db.batch();
  const evictSet = new Set(plan.evictIds);

  for (const item of plan.upserts) {
    if (evictSet.has(item.id)) continue;
    const ref = memCol.doc(item.id);
    const createdTs = Timestamp.fromMillis(item.createdAtMs) as unknown as FirestoreTimestamp;
    const updatedTs = Timestamp.fromMillis(item.updatedAtMs) as unknown as FirestoreTimestamp;
    const docData: MemoryDoc = {
      aiId: params.aiId,
      key: item.fact.key,
      text: item.fact.text,
      sourceUid: item.fact.sourceUid,
      sourceMessageId: item.fact.sourceMessageId,
      createdAt: createdTs,
      updatedAt: updatedTs,
      deletedAt: null,
    };
    batch.set(ref, docData);
  }

  for (const evictId of plan.evictIds) {
    batch.delete(memCol.doc(evictId));
  }

  await batch.commit();
  return {
    savedCount: plan.upserts.length,
    evictedCount: plan.evictIds.length,
  };
}
