import { z } from 'zod';
import {
  AI_HISTORY_MESSAGES,
  MAX_AI_NAME_LENGTH,
  MAX_AI_ROLE_LENGTH,
  MAX_CHAT_NAME_LENGTH,
  MAX_DISPLAY_NAME_LENGTH,
  MAX_FIGHT_ROUNDS,
  MAX_HIDDEN_TEXT_LENGTH,
  MAX_ID_LENGTH,
  MAX_MESSAGE_LENGTH,
  SAFE_ID_PATTERN,
} from '../src/config';

const safeIdRegex = new RegExp(SAFE_ID_PATTERN);
const safeIdSchema = z.string().min(1).max(MAX_ID_LENGTH).regex(safeIdRegex, 'Invalid identifier format');

const personalitySchema = z.enum(['Planner', 'Concise', 'Critical', 'Creative', 'Warm']);
const patternSchema = z.enum(['atlas', 'orbit', 'pixel', 'quill', 'ledger', 'sage', 'custom']);

export const aiReplyRequestSchema = z.object({
  chatId: safeIdSchema,
  chatName: z.string().trim().min(1).max(MAX_CHAT_NAME_LENGTH),
  aiId: safeIdSchema,
  aiName: z.string().trim().min(1).max(MAX_AI_NAME_LENGTH),
  aiRole: z.string().trim().max(MAX_AI_ROLE_LENGTH).optional(),
  ownerName: z.string().trim().min(1).max(MAX_DISPLAY_NAME_LENGTH),
  personality: personalitySchema,
  learningEnabled: z.boolean(),
  prompt: z.string().trim().min(1).max(MAX_MESSAGE_LENGTH),
  history: z
    .array(
      z.object({
        senderName: z.string().trim().min(1).max(MAX_DISPLAY_NAME_LENGTH),
        isAi: z.boolean(),
        aiName: z.string().trim().max(MAX_AI_NAME_LENGTH).optional(),
        text: z.string().max(MAX_MESSAGE_LENGTH),
        time: z.string().max(32),
      })
    )
    .max(AI_HISTORY_MESSAGES * 2)
    .default([]),
  projectSummary: z.string().trim().max(800).optional(),
});

export const fightTurnRequestSchema = z.object({
  chatId: safeIdSchema,
  topic: z.string().trim().min(2).max(200),
  roundNumber: z.number().int().min(1).max(MAX_FIGHT_ROUNDS),
  sideA: z.object({
    aiId: safeIdSchema,
    aiName: z.string().trim().min(1).max(MAX_AI_NAME_LENGTH),
    ownerName: z.string().trim().min(1).max(MAX_DISPLAY_NAME_LENGTH),
    pattern: patternSchema,
  }),
  sideB: z.object({
    aiId: safeIdSchema,
    aiName: z.string().trim().min(1).max(MAX_AI_NAME_LENGTH),
    ownerName: z.string().trim().min(1).max(MAX_DISPLAY_NAME_LENGTH),
    pattern: patternSchema,
  }),
  previousRounds: z
    .array(
      z.object({
        roundNumber: z.number().int().min(1).max(MAX_FIGHT_ROUNDS),
        sideAArgument: z.string().max(1200),
        sideBArgument: z.string().max(1200),
      })
    )
    .max(MAX_FIGHT_ROUNDS)
    .default([]),
});

export const hiddenSealRequestSchema = z.object({
  label: z.string().trim().min(1).max(120),
  plaintext: z.string().trim().min(1).max(MAX_HIDDEN_TEXT_LENGTH),
});

export const hiddenRevealRequestSchema = z.object({
  ciphertext: z.string().min(1).max(4096),
  iv: z.string().min(1).max(128),
  tag: z.string().min(1).max(128),
});

export const keySealRequestSchema = z.object({
  aiId: safeIdSchema,
  providerModel: z.string().trim().min(1).max(80),
  credentialLabel: z.string().trim().min(1).max(160).optional(),
});

export const ticTacToeMoveRequestSchema = z.object({
  cells: z.array(z.union([z.literal('X'), z.literal('O'), z.null()])).length(9),
  cellIndex: z.number().int().min(0).max(8),
});
