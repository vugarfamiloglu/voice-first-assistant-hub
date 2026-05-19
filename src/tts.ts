import OpenAI from 'openai';
import { config } from './config.js';
import { logger } from './logger.js';

const openai = new OpenAI({ apiKey: config.openai.apiKey });

/**
 * Synthesize a single text fragment to MP3 audio.
 * Returns the audio bytes.
 */
export async function synthesize(text: string): Promise<Buffer> {
  const cleaned = text.trim();
  if (!cleaned) return Buffer.alloc(0);

  const started = Date.now();
  const response = await openai.audio.speech.create({
    model: config.openai.ttsModel,
    voice: config.openai.ttsVoice,
    input: cleaned,
    response_format: 'mp3',
    speed: 1.0,
  });

  const buffer = Buffer.from(await response.arrayBuffer());
  logger.debug(
    { chars: cleaned.length, bytes: buffer.length, durationMs: Date.now() - started },
    'TTS synthesized',
  );
  return buffer;
}

/**
 * SentenceChunker buffers streaming text tokens and emits whole sentences
 * (or sentence-like fragments) as soon as a terminator is seen.
 *
 * This is what makes our TTS feel "streaming" — each completed sentence
 * is synthesized while Claude is still generating the next one.
 */
export class SentenceChunker {
  private buffer = '';
  // Match the FIRST occurrence of sentence-terminating punctuation.
  // Allow inline abbreviations to skip false positives roughly.
  private readonly terminator = /([.!?؟…])(\s|$)/;
  // Some abbreviations that should NOT end a sentence.
  private readonly nonTerminating = new Set(['Mr.', 'Mrs.', 'Ms.', 'Dr.', 'Jr.', 'Sr.', 'St.', 'vs.', 'etc.', 'e.g.', 'i.e.']);

  push(token: string): string[] {
    this.buffer += token;
    const sentences: string[] = [];
    while (true) {
      const match = this.terminator.exec(this.buffer);
      if (!match) break;
      const endIndex = match.index + 1;
      const candidate = this.buffer.slice(0, endIndex).trim();
      // Cheap abbreviation check: last word before the punctuation
      const tail = candidate.match(/(\S+)$/)?.[1] ?? '';
      if (this.nonTerminating.has(tail)) {
        // Don't split here; advance past this terminator and continue scanning
        this.buffer = this.buffer.slice(0, endIndex) + ' ' + this.buffer.slice(endIndex + 1);
        // Defensive: prevent infinite loop by truncating the searched part
        break;
      }
      if (candidate.length >= 8) {
        sentences.push(candidate);
        this.buffer = this.buffer.slice(endIndex).trimStart();
      } else {
        break;
      }
    }
    return sentences;
  }

  /** Flush remaining buffered text as a final sentence (if non-trivial). */
  flush(): string | null {
    const remaining = this.buffer.trim();
    this.buffer = '';
    return remaining.length > 0 ? remaining : null;
  }
}
