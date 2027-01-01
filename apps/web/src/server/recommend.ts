import { createServerFn } from '@tanstack/react-start';
import { GoogleGenAI } from '@google/genai';
import {
  RecommendationRequestSchema,
  RecommendationResponseSchema,
  type RecommendationRequest,
  type RecommendationResponse,
} from '@weather/shared';
import {
  buildSystemInstruction,
  buildUserPrompt,
  responseSchema,
} from '~/features/recommendation/prompts';
import { generateWithClaude } from './claude';

const MODEL_CHAIN = ['gemini-2.5-flash-lite', 'gemini-2.5-flash'] as const;

/** Across all Gemini attempts; leaves Claude (40 s) room within the 60 s function limit. */
const GEMINI_BUDGET_MS = 15_000;

function isTransient(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /\b(503|429|500|502|504|UNAVAILABLE|RESOURCE_EXHAUSTED|overload)/i.test(msg);
}

async function generate(
  ai: GoogleGenAI,
  model: string,
  data: RecommendationRequest,
  abortSignal: AbortSignal,
): Promise<string> {
  const response = await ai.models.generateContent({
    model,
    contents: buildUserPrompt(data),
    config: {
      systemInstruction: buildSystemInstruction(),
      responseMimeType: 'application/json',
      responseSchema,
      temperature: 0.6,
      abortSignal,
    },
  });
  const text = response.text;
  if (!text) throw new Error('Gemini returned an empty response.');
  return text;
}

async function generateWithGemini(apiKey: string, data: RecommendationRequest): Promise<unknown> {
  const ai = new GoogleGenAI({ apiKey });
  const signal = AbortSignal.timeout(GEMINI_BUDGET_MS);
  let lastError: unknown;
  for (const model of MODEL_CHAIN) {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        return JSON.parse(await generate(ai, model, data, signal));
      } catch (err) {
        lastError = err;
        if (signal.aborted || !isTransient(err)) throw err;
        if (attempt === 0) await new Promise((r) => setTimeout(r, 600));
      }
    }
  }
  throw lastError;
}

function toResponse(output: unknown): RecommendationResponse {
  return RecommendationResponseSchema.parse({
    ...(output as object),
    generatedAt: new Date().toISOString(),
  });
}

export const recommend = createServerFn({ method: 'POST' })
  .validator((data: unknown) => RecommendationRequestSchema.parse(data))
  .handler(async ({ data }): Promise<RecommendationResponse> => {
    const geminiKey = process.env.GEMINI_API_KEY;
    const anthropicKey = process.env.ANTHROPIC_API_KEY;
    if (!geminiKey && !anthropicKey) {
      throw new Error('Set GEMINI_API_KEY or ANTHROPIC_API_KEY on the server.');
    }

    if (geminiKey) {
      try {
        return toResponse(await generateWithGemini(geminiKey, data));
      } catch (err) {
        console.error('Gemini recommendation failed:', err);
        if (!anthropicKey) {
          throw new Error('Outfit suggestions are temporarily unavailable.');
        }
      }
    }

    try {
      return toResponse(await generateWithClaude(anthropicKey!, data));
    } catch (err) {
      console.error('Claude recommendation failed:', err);
      throw new Error('Outfit suggestions are temporarily unavailable.');
    }
  });
