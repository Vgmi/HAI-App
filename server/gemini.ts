import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import { DEFAULT_GEMINI_MODEL, ESTIMATED_REPLY_COST_EUR } from '../src/config';
import type { AiReplyData, AiReplyRequest, FightTurnData, FightTurnRequest } from '../src/types';
import { sanitizeHistoryForAi } from './crypto';
import { buildServerSystemInstruction } from './personas';

function createGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    const err = new Error('GEMINI_API_KEY is not configured in Settings > Secrets.');
    (err as Error & { statusCode?: number; code?: string }).statusCode = 503;
    (err as Error & { statusCode?: number; code?: string }).code = 'GEMINI_KEY_MISSING';
    throw err;
  }

  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

export function mapGeminiError(err: unknown): { status: number; code: string; message: string } {
  const raw = err instanceof Error ? err.message : String(err);
  const custom = err as { statusCode?: number; code?: string; status?: number };

  if (custom.code === 'GEMINI_KEY_MISSING') {
    return {
      status: 503,
      code: 'GEMINI_KEY_MISSING',
      message: 'Gemini API key is not configured in Settings > Secrets.',
    };
  }
  if (raw.includes('429') || raw.includes('RESOURCE_EXHAUSTED')) {
    return {
      status: 429,
      code: 'RATE_LIMITED',
      message: 'Gemini quota reached. Wait a moment or check your key in Settings > Secrets.',
    };
  }
  if (raw.includes('403') || raw.includes('401') || raw.includes('API_KEY_INVALID') || raw.includes('PERMISSION_DENIED')) {
    return {
      status: 502,
      code: 'UPSTREAM_AUTH_ERROR',
      message: 'Gemini rejected the configured API key. Verify GEMINI_API_KEY in Settings > Secrets.',
    };
  }
  if (raw.includes('404') || raw.includes('NOT_FOUND')) {
    return {
      status: 502,
      code: 'MODEL_UNAVAILABLE',
      message: 'Configured Gemini model was not found.',
    };
  }
  return {
    status: 502,
    code: 'AI_GENERATION_FAILED',
    message: 'AI member could not generate a reply right now. Please try again.',
  };
}

export async function generateAiMemberReply(input: AiReplyRequest): Promise<AiReplyData> {
  const ai = createGeminiClient();
  const safeHistory = sanitizeHistoryForAi(input.history);
  const systemInstruction = buildServerSystemInstruction({
    aiId: input.aiId,
    aiName: input.aiName,
    aiRole: input.aiRole,
    ownerName: input.ownerName,
    personality: input.personality,
    learningEnabled: input.learningEnabled,
    chatName: input.chatName,
    projectSummary: input.projectSummary,
  });

  const transcriptLines = safeHistory.map((m) =>
    m.isAi ? `[${m.time}] ${m.aiName || m.senderName} (AI): ${m.text}` : `[${m.time}] ${m.senderName}: ${m.text}`
  );

  const userPrompt = [
    transcriptLines.length > 0 ? `Recent visible messages in ${input.chatName}:\n${transcriptLines.join('\n')}` : '',
    `Latest message directed to you:\n${input.prompt}`,
  ]
    .filter(Boolean)
    .join('\n\n');

  const response = await ai.models.generateContent({
    model: DEFAULT_GEMINI_MODEL,
    contents: userPrompt,
    config: {
      systemInstruction,
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
    },
  });

  const replyText = (response.text ?? '').trim();
  if (!replyText) {
    throw new Error('Empty response from Gemini model');
  }

  return {
    replyText,
    model: DEFAULT_GEMINI_MODEL,
    estimatedCostEur: ESTIMATED_REPLY_COST_EUR,
    generatedAt: new Date().toISOString(),
  };
}

export async function generateFightRound(input: FightTurnRequest): Promise<FightTurnData> {
  const ai = createGeminiClient();
  const prior = input.previousRounds
    .map(
      (r) =>
        `Round ${r.roundNumber}:\n- ${input.sideA.aiName}: ${r.sideAArgument}\n- ${input.sideB.aiName}: ${r.sideBArgument}`
    )
    .join('\n\n');

  const prompt = [
    `Topic: "${input.topic}"`,
    `Generate Round ${input.roundNumber} of a structured, constructive debate between two AI members in a group chat.`,
    `Side A: ${input.sideA.aiName} (owned by ${input.sideA.ownerName}) — argues for the structured / low-friction / predictable option.`,
    `Side B: ${input.sideB.aiName} (owned by ${input.sideB.ownerName}) — argues for the cost-saving / flexible / alternative option.`,
    prior ? `Previous rounds:\n${prior}` : 'This is Round 1 opening statements.',
    'Each side must write 2 concise, concrete, persuasive sentences directly addressing the topic and any prior round.',
  ].join('\n\n');

  const response = await ai.models.generateContent({
    model: DEFAULT_GEMINI_MODEL,
    contents: prompt,
    config: {
      systemInstruction:
        'You orchestrate concise, respectful, high-signal AI group debates inside HAI. Output strict JSON matching the schema.',
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          sideAArgument: {
            type: Type.STRING,
            description: 'Concise 2-sentence argument from Side A.',
          },
          sideBArgument: {
            type: Type.STRING,
            description: 'Concise 2-sentence counter-argument from Side B.',
          },
        },
        required: ['sideAArgument', 'sideBArgument'],
      },
    },
  });

  const parsed = JSON.parse((response.text ?? '{}').trim()) as {
    sideAArgument?: string;
    sideBArgument?: string;
  };

  if (!parsed.sideAArgument || !parsed.sideBArgument) {
    throw new Error('Malformed structured JSON from Gemini fight generator');
  }

  return {
    roundNumber: input.roundNumber,
    sideAArgument: parsed.sideAArgument.trim(),
    sideBArgument: parsed.sideBArgument.trim(),
    model: DEFAULT_GEMINI_MODEL,
  };
}
