import type Anthropic from '@anthropic-ai/sdk';

/**
 * Tool definitions in Anthropic's tool-use format.
 * Each tool maps to a handler in `handlers.ts`.
 */
export const tools: Anthropic.Messages.Tool[] = [
  {
    name: 'get_weather',
    description:
      'Get current weather and a short forecast for a location. Use whenever the user asks about weather, temperature, rain, or forecast.',
    input_schema: {
      type: 'object',
      properties: {
        location: {
          type: 'string',
          description: 'City name, optionally with country, e.g. "Baku" or "Paris, France".',
        },
      },
      required: ['location'],
    },
  },
  {
    name: 'search_web',
    description:
      'Search the web for facts, news, definitions, or quick answers. Use when the user asks about current events or anything that needs up-to-date information.',
    input_schema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'The search query.' },
      },
      required: ['query'],
    },
  },
  {
    name: 'set_reminder',
    description:
      'Save a reminder for the user. Use when the user says "remind me to ..." or asks you to remember a task.',
    input_schema: {
      type: 'object',
      properties: {
        text: { type: 'string', description: 'The reminder text.' },
        due_at: {
          type: 'string',
          description:
            'Optional ISO 8601 datetime (YYYY-MM-DD HH:mm). Leave empty if the user did not give a specific time.',
        },
      },
      required: ['text'],
    },
  },
  {
    name: 'list_reminders',
    description: 'List the user\'s pending reminders. Use when the user asks "what are my reminders" or similar.',
    input_schema: {
      type: 'object',
      properties: {
        limit: {
          type: 'integer',
          description: 'Max reminders to return. Default 10.',
        },
      },
    },
  },
  {
    name: 'save_note',
    description:
      'Save a note for the user. Use when the user says "remember this", "take a note", or "save this idea". Capture the substantive content, not the phrasing.',
    input_schema: {
      type: 'object',
      properties: {
        content: { type: 'string', description: 'The note content.' },
        tags: {
          type: 'array',
          items: { type: 'string' },
          description: 'Optional short tags for retrieval.',
        },
      },
      required: ['content'],
    },
  },
  {
    name: 'recall_note',
    description:
      'Search the user\'s saved notes for a topic. Use when the user asks "what did I say about X" or "find my note about Y".',
    input_schema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Search query.' },
      },
      required: ['query'],
    },
  },
];

export function getTool(name: string): Anthropic.Messages.Tool | undefined {
  return tools.find((t) => t.name === name);
}
