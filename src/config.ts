import { config as loadEnv } from 'dotenv';
import { z } from 'zod';
import { resolve } from 'node:path';

loadEnv();

const envSchema = z.object({
  PORT: z.coerce.number().int().positive().default(3000),
  HOST: z.string().default('0.0.0.0'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),

  ANTHROPIC_API_KEY: z.string().min(1, 'ANTHROPIC_API_KEY is required'),
  CLAUDE_MODEL: z.string().default('claude-sonnet-4-6'),
  CLAUDE_MAX_TOKENS: z.coerce.number().int().positive().default(1024),

  DEEPGRAM_API_KEY: z.string().min(1, 'DEEPGRAM_API_KEY is required'),
  DEEPGRAM_MODEL: z.string().default('nova-2'),
  DEEPGRAM_LANGUAGE: z.string().default('en'),

  OPENAI_API_KEY: z.string().min(1, 'OPENAI_API_KEY is required'),
  TTS_MODEL: z.string().default('tts-1'),
  TTS_VOICE: z.enum(['alloy', 'echo', 'fable', 'onyx', 'nova', 'shimmer']).default('nova'),

  DATABASE_PATH: z.string().default('./data/assistant.db'),

  ASSISTANT_NAME: z.string().default('Aurora'),
  ASSISTANT_PERSONA: z.string().default('a concise, friendly voice assistant'),
});

const parsed = envSchema.safeParse(process.env);
if (!parsed.success) {
  console.error('Invalid environment configuration:\n', parsed.error.flatten().fieldErrors);
  process.exit(1);
}

const env = parsed.data;

export const config = {
  server: { port: env.PORT, host: env.HOST, logLevel: env.LOG_LEVEL },
  anthropic: {
    apiKey: env.ANTHROPIC_API_KEY,
    model: env.CLAUDE_MODEL,
    maxTokens: env.CLAUDE_MAX_TOKENS,
  },
  deepgram: {
    apiKey: env.DEEPGRAM_API_KEY,
    model: env.DEEPGRAM_MODEL,
    language: env.DEEPGRAM_LANGUAGE,
  },
  openai: {
    apiKey: env.OPENAI_API_KEY,
    ttsModel: env.TTS_MODEL,
    ttsVoice: env.TTS_VOICE,
  },
  dbPath: resolve(env.DATABASE_PATH),
  assistant: {
    name: env.ASSISTANT_NAME,
    persona: env.ASSISTANT_PERSONA,
  },
} as const;
