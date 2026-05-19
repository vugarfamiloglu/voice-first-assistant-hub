/**
 * Shared event types for the WebSocket protocol.
 *
 * The actual wire format is:
 *   - Binary frames  → audio bytes (client → server only)
 *   - Text frames    → JSON `ClientEvent` or `ServerEvent`
 *   - Binary frames from server → audio bytes (TTS playback)
 */

export type ClientEvent =
  | { type: 'start'; userId: string }
  | { type: 'stop' }
  | { type: 'cancel' };

export type ServerEvent =
  | { type: 'transcript_interim'; text: string }
  | { type: 'transcript_final'; text: string }
  | { type: 'llm_start' }
  | { type: 'llm_token'; token: string }
  | { type: 'tool_call'; name: string; input: unknown }
  | { type: 'tool_result'; name: string; output: unknown }
  | { type: 'turn_end' }
  | { type: 'error'; message: string };

export interface ConversationMessage {
  role: 'user' | 'assistant';
  content: string;
}
