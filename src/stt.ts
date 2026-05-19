import { createClient, LiveTranscriptionEvents, type LiveClient } from '@deepgram/sdk';
import { config } from './config.js';
import { logger } from './logger.js';

const deepgram = createClient(config.deepgram.apiKey);

export interface DeepgramSession {
  /** Push an audio chunk (browser MediaRecorder webm/opus). */
  pushAudio: (chunk: Buffer | ArrayBuffer | Uint8Array) => void;
  /** Tell Deepgram the user has stopped speaking and to finalize. */
  finish: () => void;
  /** Close the connection. */
  close: () => void;
}

export interface StreamCallbacks {
  onInterim?: (text: string) => void;
  onFinal?: (text: string) => void;
  onError?: (err: unknown) => void;
  onClose?: () => void;
}

/**
 * Open a Deepgram streaming-STT WebSocket session and return a small
 * facade for pushing audio and finalizing.
 *
 * Deepgram accepts webm/opus directly (the default MediaRecorder output
 * in Chrome / Edge / Firefox).
 */
export function openDeepgramStream(callbacks: StreamCallbacks): DeepgramSession {
  const live: LiveClient = deepgram.listen.live({
    model: config.deepgram.model,
    language: config.deepgram.language,
    encoding: 'opus',
    smart_format: true,
    interim_results: true,
    endpointing: 300, // ms of silence to trigger end-of-utterance
    punctuate: true,
  });

  let finalBuffer = '';

  live.on(LiveTranscriptionEvents.Open, () => {
    logger.debug('Deepgram socket opened');
  });

  live.on(LiveTranscriptionEvents.Transcript, (data: {
    is_final?: boolean;
    speech_final?: boolean;
    channel?: { alternatives: Array<{ transcript: string }> };
  }) => {
    const transcript = data.channel?.alternatives[0]?.transcript ?? '';
    if (!transcript) return;

    if (data.is_final) {
      finalBuffer += (finalBuffer ? ' ' : '') + transcript;
      if (data.speech_final) {
        const text = finalBuffer.trim();
        finalBuffer = '';
        if (text) callbacks.onFinal?.(text);
      }
    } else {
      callbacks.onInterim?.(transcript);
    }
  });

  live.on(LiveTranscriptionEvents.Error, (err: unknown) => {
    logger.error({ err }, 'Deepgram error');
    callbacks.onError?.(err);
  });

  live.on(LiveTranscriptionEvents.Close, () => {
    logger.debug('Deepgram socket closed');
    if (finalBuffer.trim()) {
      callbacks.onFinal?.(finalBuffer.trim());
      finalBuffer = '';
    }
    callbacks.onClose?.();
  });

  return {
    pushAudio: (chunk) => {
      try {
        // SDK accepts Buffer / Uint8Array directly
        live.send(chunk as Buffer);
      } catch (err) {
        logger.warn({ err }, 'Failed to send audio chunk');
      }
    },
    finish: () => {
      try {
        live.finish();
      } catch (err) {
        logger.warn({ err }, 'Failed to finish Deepgram session');
      }
    },
    close: () => {
      try {
        live.requestClose();
      } catch (err) {
        // ignore
      }
    },
  };
}
