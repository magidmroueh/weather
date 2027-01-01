import Anthropic from '@anthropic-ai/sdk';
import { betaJSONSchemaOutputFormat } from '@anthropic-ai/sdk/helpers/beta/json-schema';
import type { RecommendationRequest } from '@weather/shared';
import { buildSystemInstruction, buildUserPrompt } from '~/features/recommendation/prompts';

const text = { type: 'string' } as const;
const flag = { type: 'boolean' } as const;
const texts = { type: 'array', items: text } as const;

/** JSON Schema twin of the Gemini `responseSchema` in prompts.ts; keep the two in step. */
const outputFormat = betaJSONSchemaOutputFormat({
  type: 'object',
  properties: {
    results: {
      type: 'array',
      items: {
        anyOf: [
          {
            type: 'object',
            properties: {
              kind: { type: 'string', enum: ['person'] },
              memberId: text,
              rationale: text,
              alerts: texts,
              outfit: {
                type: 'object',
                properties: {
                  top: text,
                  bottom: text,
                  outerwear: { anyOf: [text, { type: 'null' }] },
                  footwear: text,
                  accessories: texts,
                },
                required: ['top', 'bottom', 'outerwear', 'footwear', 'accessories'],
                additionalProperties: false,
              },
            },
            required: ['kind', 'memberId', 'rationale', 'alerts', 'outfit'],
            additionalProperties: false,
          },
          {
            type: 'object',
            properties: {
              kind: { type: 'string', enum: ['pet'] },
              memberId: text,
              rationale: text,
              alerts: texts,
              advice: {
                type: 'object',
                properties: {
                  walkRecommended: flag,
                  bestWalkTime: text,
                  pawProtection: flag,
                  coatNeeded: flag,
                  hydrationReminder: flag,
                  notes: texts,
                },
                required: [
                  'walkRecommended',
                  'bestWalkTime',
                  'pawProtection',
                  'coatNeeded',
                  'hydrationReminder',
                  'notes',
                ],
                additionalProperties: false,
              },
            },
            required: ['kind', 'memberId', 'rationale', 'alerts', 'advice'],
            additionalProperties: false,
          },
        ],
      },
    },
  },
  required: ['results'],
  additionalProperties: false,
});

export async function generateWithClaude(
  apiKey: string,
  data: RecommendationRequest,
): Promise<unknown> {
  // Someone is already waiting after Gemini failed, so one bounded attempt.
  const client = new Anthropic({ apiKey, timeout: 40_000, maxRetries: 0 });
  const response = await client.beta.messages.parse({
    model: 'claude-opus-5-6',
    max_tokens: 16_000,
    system: buildSystemInstruction(),
    messages: [{ role: 'user', content: buildUserPrompt(data) }],
    output_config: { effort: 'low', format: outputFormat },
    // If a safety check declines the request, let the API retry it on another Claude model.
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
  });
  if (response.stop_reason !== 'end_turn' || !response.parsed_output) {
    throw new Error(`Claude returned no usable output (${response.stop_reason}).`);
  }
  return response.parsed_output;
}
