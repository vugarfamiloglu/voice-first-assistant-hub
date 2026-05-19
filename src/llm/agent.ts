import Anthropic from '@anthropic-ai/sdk';
import { config } from '../config.js';
import { logger } from '../logger.js';
import { tools } from './tools.js';
import { dispatchTool, type ToolContext } from './handlers.js';

const client = new Anthropic({ apiKey: config.anthropic.apiKey });

function buildSystemPrompt(): string {
  return [
    `You are ${config.assistant.name}, ${config.assistant.persona}.`,
    '',
    'Style rules:',
    ' - Keep replies short. The user hears them, they do not read them.',
    ' - Speak naturally, like a conversation. No markdown, no bullet lists, no code blocks.',
    ' - Confirm actions briefly ("Saved", "Done", "Got it") — do not narrate every step.',
    ' - Numbers, dates, and times: spell them out the way a person would say them.',
    ' - If a tool fails, say so plainly and move on. Do not apologize repeatedly.',
    '',
    'Tool use:',
    ' - You have tools for weather, web search, reminders, and notes.',
    ' - Prefer calling a tool over guessing. If asked about current weather or news, call the tool.',
    ' - When the user gives you something worth remembering long-term, save it as a note unless they only asked for a one-time reminder.',
    '',
    'Today is ' + new Date().toISOString().slice(0, 10) + '.',
  ].join('\n');
}

export interface AgentCallbacks {
  onText: (token: string) => void;
  onToolCall: (name: string, input: unknown) => void;
  onToolResult: (name: string, result: unknown) => void;
}

export interface AgentInput {
  history: Array<{ role: 'user' | 'assistant'; content: string }>;
  userMessage: string;
  ctx: ToolContext;
  callbacks: AgentCallbacks;
  signal?: AbortSignal;
}

/**
 * Run one user turn through the Claude agent loop with tool use.
 * Streams text tokens via callbacks.onText.
 * Returns the full assistant text response (for storage).
 */
export async function runAgentTurn(input: AgentInput): Promise<string> {
  const { history, userMessage, ctx, callbacks, signal } = input;

  // Build messages from prior history + this user turn
  const messages: Anthropic.Messages.MessageParam[] = [
    ...history.map((m) => ({ role: m.role, content: m.content })),
    { role: 'user' as const, content: userMessage },
  ];

  let fullText = '';
  let iterations = 0;
  const MAX_ITERATIONS = 6;

  while (iterations < MAX_ITERATIONS) {
    if (signal?.aborted) throw new Error('aborted');
    iterations++;

    logger.debug({ iteration: iterations, messageCount: messages.length }, 'Claude turn');

    const stream = await client.messages.stream(
      {
        model: config.anthropic.model,
        max_tokens: config.anthropic.maxTokens,
        system: buildSystemPrompt(),
        tools,
        messages,
      },
      { signal },
    );

    let textThisRound = '';
    const toolUses: Array<{ id: string; name: string; input: Record<string, unknown> }> = [];

    stream.on('text', (delta: string) => {
      textThisRound += delta;
      callbacks.onText(delta);
    });

    // Wait for the message to finalize, then inspect content blocks
    const message = await stream.finalMessage();

    for (const block of message.content) {
      if (block.type === 'tool_use') {
        toolUses.push({
          id: block.id,
          name: block.name,
          input: (block.input as Record<string, unknown>) ?? {},
        });
      }
    }

    fullText += textThisRound;

    // If Claude is done (no tool use), we're finished
    if (message.stop_reason !== 'tool_use' || toolUses.length === 0) {
      logger.debug({ stopReason: message.stop_reason }, 'Claude finished');
      return fullText.trim();
    }

    // Run all tool calls in this round
    const toolResults: Anthropic.Messages.ToolResultBlockParam[] = [];
    for (const call of toolUses) {
      callbacks.onToolCall(call.name, call.input);
      const result = await dispatchTool(call.name, call.input, ctx);
      callbacks.onToolResult(call.name, result);
      toolResults.push({
        type: 'tool_result',
        tool_use_id: call.id,
        content: JSON.stringify(result),
      });
    }

    // Append assistant message (full content blocks) + tool_result user message
    messages.push({ role: 'assistant', content: message.content });
    messages.push({ role: 'user', content: toolResults });

    // Loop back: ask Claude to continue with tool results
  }

  logger.warn({ iterations }, 'Agent loop hit max iterations');
  return fullText.trim() || 'I had trouble completing that. Could you rephrase?';
}
