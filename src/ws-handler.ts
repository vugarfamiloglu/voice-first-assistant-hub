import type { WebSocket } from '@fastify/websocket';
import { openDeepgramStream, type DeepgramSession } from './stt.js';
import { synthesize, SentenceChunker } from './tts.js';
import { runAgentTurn } from './llm/agent.js';
import {
  startConversation,
  endConversation,
  addMessage,
  getConversationHistory,
} from './storage.js';
import { logger } from './logger.js';
import type { ClientEvent, ServerEvent } from './types.js';

interface Session {
  userId: string;
  conversationId: number;
  stt: DeepgramSession;
  abortController: AbortController | null;
}

function send(ws: WebSocket, event: ServerEvent): void {
  if (ws.readyState !== 1 /* OPEN */) return;
  ws.send(JSON.stringify(event));
}

function sendBinary(ws: WebSocket, data: Buffer): void {
  if (ws.readyState !== 1) return;
  ws.send(data);
}

export function handleConnection(ws: WebSocket): void {
  let session: Session | null = null;

  ws.on('message', async (raw: Buffer, isBinary: boolean) => {
    if (isBinary) {
      // Audio chunk → forward to Deepgram
      if (session) session.stt.pushAudio(raw);
      return;
    }

    let event: ClientEvent;
    try {
      event = JSON.parse(raw.toString('utf8')) as ClientEvent;
    } catch (err) {
      logger.warn({ err }, 'Invalid JSON frame from client');
      send(ws, { type: 'error', message: 'Invalid JSON' });
      return;
    }

    switch (event.type) {
      case 'start':
        if (session) {
          // Already started — ignore
          logger.debug({ userId: event.userId }, 'Duplicate start event');
          return;
        }
        startSession(event.userId);
        break;

      case 'stop':
        if (!session) return;
        session.stt.finish();
        break;

      case 'cancel':
        if (session?.abortController) {
          logger.info({ userId: session.userId }, 'Aborting in-flight turn');
          session.abortController.abort();
        }
        break;
    }
  });

  ws.on('close', () => {
    if (session) {
      session.stt.close();
      endConversation(session.conversationId);
      logger.info({ userId: session.userId }, 'Session closed');
    }
  });

  function startSession(userId: string): void {
    const conversationId = startConversation(userId);
    logger.info({ userId, conversationId }, 'Session started');

    const stt = openDeepgramStream({
      onInterim: (text) => send(ws, { type: 'transcript_interim', text }),
      onFinal: (text) => {
        send(ws, { type: 'transcript_final', text });
        // Kick off agent turn (don't await — let further events queue)
        void runTurn(text);
      },
      onError: (err) => {
        const message = err instanceof Error ? err.message : 'STT error';
        send(ws, { type: 'error', message });
      },
    });

    session = { userId, conversationId, stt, abortController: null };
  }

  async function runTurn(userMessage: string): Promise<void> {
    if (!session) return;
    const ctx = session;

    addMessage(ctx.conversationId, 'user', userMessage);

    const history = getConversationHistory(ctx.conversationId)
      .filter((m): m is { role: 'user' | 'assistant'; content: string } =>
        m.role === 'user' || m.role === 'assistant',
      )
      // Drop the just-inserted user message so we don't duplicate it
      .slice(0, -1);

    send(ws, { type: 'llm_start' });

    const abort = new AbortController();
    session.abortController = abort;

    const chunker = new SentenceChunker();
    // Serialize TTS so audio plays in order
    let ttsQueue: Promise<void> = Promise.resolve();

    const enqueueTTS = (text: string) => {
      ttsQueue = ttsQueue.then(async () => {
        if (abort.signal.aborted) return;
        try {
          const audio = await synthesize(text);
          if (!abort.signal.aborted && audio.length > 0) {
            sendBinary(ws, audio);
          }
        } catch (err) {
          logger.warn({ err }, 'TTS synth failed');
        }
      });
    };

    try {
      const finalText = await runAgentTurn({
        history,
        userMessage,
        ctx: { userId: ctx.userId },
        signal: abort.signal,
        callbacks: {
          onText: (token) => {
            send(ws, { type: 'llm_token', token });
            for (const sentence of chunker.push(token)) {
              enqueueTTS(sentence);
            }
          },
          onToolCall: (name, input) => send(ws, { type: 'tool_call', name, input }),
          onToolResult: (name, output) => send(ws, { type: 'tool_result', name, output }),
        },
      });

      const tail = chunker.flush();
      if (tail) enqueueTTS(tail);

      addMessage(ctx.conversationId, 'assistant', finalText);

      // Wait for all queued TTS chunks to finish before signaling turn end
      await ttsQueue;
      send(ws, { type: 'turn_end' });
    } catch (err) {
      if (abort.signal.aborted) {
        logger.info('Turn aborted');
        send(ws, { type: 'turn_end' });
      } else {
        const message = err instanceof Error ? err.message : 'Agent error';
        logger.error({ err }, 'Turn failed');
        send(ws, { type: 'error', message });
      }
    } finally {
      session.abortController = null;
    }
  }
}
