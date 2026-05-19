import { request } from 'undici';
import { z } from 'zod';
import {
  createReminder,
  listReminders,
  createNote,
  searchNotes,
} from '../storage.js';
import { logger } from '../logger.js';

export interface ToolContext {
  userId: string;
}

export interface ToolHandler {
  schema: z.ZodTypeAny;
  run: (input: unknown, ctx: ToolContext) => Promise<unknown>;
}

// ─────────────────────────── get_weather ───────────────────────────

const WeatherInput = z.object({ location: z.string().min(1) });

interface GeoResult {
  latitude: number;
  longitude: number;
  name: string;
  country?: string;
  timezone?: string;
}

async function geocode(location: string): Promise<GeoResult | null> {
  const url = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(location)}&count=1&language=en&format=json`;
  const { body } = await request(url);
  const data = (await body.json()) as { results?: GeoResult[] };
  return data.results?.[0] ?? null;
}

const WMO_DESCRIPTIONS: Record<number, string> = {
  0: 'clear sky', 1: 'mainly clear', 2: 'partly cloudy', 3: 'overcast',
  45: 'fog', 48: 'depositing rime fog',
  51: 'light drizzle', 53: 'moderate drizzle', 55: 'dense drizzle',
  61: 'light rain', 63: 'moderate rain', 65: 'heavy rain',
  71: 'light snow', 73: 'moderate snow', 75: 'heavy snow',
  80: 'rain showers', 81: 'heavy rain showers', 82: 'violent rain showers',
  95: 'thunderstorm', 96: 'thunderstorm with hail', 99: 'severe thunderstorm with hail',
};

const weather: ToolHandler = {
  schema: WeatherInput,
  async run(input) {
    const { location } = WeatherInput.parse(input);
    const place = await geocode(location);
    if (!place) return { ok: false, error: `Could not find a location matching "${location}"` };

    const url = `https://api.open-meteo.com/v1/forecast?latitude=${place.latitude}&longitude=${place.longitude}&current=temperature_2m,relative_humidity_2m,weather_code,wind_speed_10m&daily=weather_code,temperature_2m_max,temperature_2m_min&timezone=auto&forecast_days=3`;
    const { body } = await request(url);
    const data = (await body.json()) as {
      current: { temperature_2m: number; weather_code: number; wind_speed_10m: number; relative_humidity_2m: number };
      daily: { time: string[]; weather_code: number[]; temperature_2m_max: number[]; temperature_2m_min: number[] };
    };

    const cur = data.current;
    const forecast = data.daily.time.map((day, i) => ({
      date: day,
      description: WMO_DESCRIPTIONS[data.daily.weather_code[i]!] ?? 'unknown',
      high: data.daily.temperature_2m_max[i],
      low: data.daily.temperature_2m_min[i],
    }));

    return {
      location: `${place.name}${place.country ? ', ' + place.country : ''}`,
      current: {
        temperature_c: cur.temperature_2m,
        description: WMO_DESCRIPTIONS[cur.weather_code] ?? 'unknown',
        humidity: cur.relative_humidity_2m,
        wind_kmh: cur.wind_speed_10m,
      },
      forecast,
    };
  },
};

// ─────────────────────────── search_web ───────────────────────────

const SearchInput = z.object({ query: z.string().min(1) });

const searchWeb: ToolHandler = {
  schema: SearchInput,
  async run(input) {
    const { query } = SearchInput.parse(input);
    // DuckDuckGo Instant Answer API — free, no key needed.
    // Limited but works well for definitions, computations, instant answers.
    const url = `https://api.duckduckgo.com/?q=${encodeURIComponent(query)}&format=json&no_html=1&skip_disambig=1`;
    const { body } = await request(url, { headers: { 'user-agent': 'voice-assistant-hub/0.1' } });
    const data = (await body.json()) as {
      AbstractText?: string;
      AbstractURL?: string;
      Heading?: string;
      Answer?: string;
      AnswerType?: string;
      RelatedTopics?: Array<{ Text?: string; FirstURL?: string }>;
    };

    const answer = data.Answer || data.AbstractText || '';
    const related = (data.RelatedTopics ?? [])
      .slice(0, 3)
      .map((t) => t.Text)
      .filter(Boolean) as string[];

    if (!answer && related.length === 0) {
      return { ok: false, message: `No instant answer found for "${query}". Suggest a more specific query.` };
    }

    return {
      query,
      heading: data.Heading ?? null,
      answer,
      source: data.AbstractURL ?? null,
      related,
    };
  },
};

// ─────────────────────────── set_reminder ───────────────────────────

const SetReminderInput = z.object({
  text: z.string().min(1),
  due_at: z.string().optional().or(z.literal('')),
});

const setReminder: ToolHandler = {
  schema: SetReminderInput,
  async run(input, ctx) {
    const { text, due_at } = SetReminderInput.parse(input);
    const dueAt = due_at && due_at.trim() ? due_at.trim() : null;
    const id = createReminder(ctx.userId, text, dueAt);
    return { ok: true, id, text, due_at: dueAt };
  },
};

// ─────────────────────────── list_reminders ───────────────────────────

const ListRemindersInput = z.object({ limit: z.number().int().positive().max(50).default(10) });

const listRemindersTool: ToolHandler = {
  schema: ListRemindersInput,
  async run(input, ctx) {
    const { limit } = ListRemindersInput.parse(input ?? {});
    const reminders = listReminders(ctx.userId, limit);
    return { count: reminders.length, reminders };
  },
};

// ─────────────────────────── save_note ───────────────────────────

const SaveNoteInput = z.object({
  content: z.string().min(1),
  tags: z.array(z.string()).default([]),
});

const saveNote: ToolHandler = {
  schema: SaveNoteInput,
  async run(input, ctx) {
    const { content, tags } = SaveNoteInput.parse(input);
    const id = createNote(ctx.userId, content, tags);
    return { ok: true, id, content, tags };
  },
};

// ─────────────────────────── recall_note ───────────────────────────

const RecallNoteInput = z.object({ query: z.string().min(1) });

const recallNote: ToolHandler = {
  schema: RecallNoteInput,
  async run(input, ctx) {
    const { query } = RecallNoteInput.parse(input);
    const hits = searchNotes(ctx.userId, query, 5);
    if (hits.length === 0) return { ok: false, message: `No notes match "${query}".` };
    return {
      count: hits.length,
      notes: hits.map((n) => ({
        id: n.id,
        content: n.content,
        tags: JSON.parse(n.tags),
        created_at: n.created_at,
      })),
    };
  },
};

// ─────────────────────────── Registry + dispatcher ───────────────────────────

const handlers: Record<string, ToolHandler> = {
  get_weather: weather,
  search_web: searchWeb,
  set_reminder: setReminder,
  list_reminders: listRemindersTool,
  save_note: saveNote,
  recall_note: recallNote,
};

export async function dispatchTool(
  name: string,
  input: unknown,
  ctx: ToolContext,
): Promise<unknown> {
  const handler = handlers[name];
  if (!handler) {
    logger.warn({ name }, 'Unknown tool requested');
    return { ok: false, error: `Unknown tool: ${name}` };
  }
  try {
    return await handler.run(input ?? {}, ctx);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    logger.error({ err, tool: name }, 'Tool failed');
    return { ok: false, error: message };
  }
}
