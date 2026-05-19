import Database from 'better-sqlite3';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { config } from './config.js';
import { logger } from './logger.js';

mkdirSync(dirname(config.dbPath), { recursive: true });

export const db = new Database(config.dbPath);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

export function initSchema(): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS conversations (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id     TEXT    NOT NULL,
      started_at  TEXT    NOT NULL DEFAULT (datetime('now')),
      ended_at    TEXT
    );

    CREATE TABLE IF NOT EXISTS messages (
      id              INTEGER PRIMARY KEY AUTOINCREMENT,
      conversation_id INTEGER NOT NULL,
      role            TEXT    NOT NULL CHECK(role IN ('user','assistant','tool')),
      content         TEXT    NOT NULL,
      tool_name       TEXT,
      created_at      TEXT    NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (conversation_id) REFERENCES conversations(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS messages_conversation
      ON messages(conversation_id, created_at);

    CREATE TABLE IF NOT EXISTS reminders (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id     TEXT    NOT NULL,
      text        TEXT    NOT NULL,
      due_at      TEXT,
      done        INTEGER NOT NULL DEFAULT 0,
      created_at  TEXT    NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS reminders_user_due ON reminders(user_id, due_at);

    CREATE TABLE IF NOT EXISTS notes (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id     TEXT    NOT NULL,
      content     TEXT    NOT NULL,
      tags        TEXT    NOT NULL DEFAULT '[]',
      created_at  TEXT    NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS notes_user_created ON notes(user_id, created_at DESC);

    CREATE VIRTUAL TABLE IF NOT EXISTS notes_fts
      USING fts5(content, tags, content='notes', content_rowid='id');

    CREATE TRIGGER IF NOT EXISTS notes_ai AFTER INSERT ON notes BEGIN
      INSERT INTO notes_fts(rowid, content, tags) VALUES (new.id, new.content, new.tags);
    END;
    CREATE TRIGGER IF NOT EXISTS notes_ad AFTER DELETE ON notes BEGIN
      INSERT INTO notes_fts(notes_fts, rowid, content, tags) VALUES('delete', old.id, old.content, old.tags);
    END;
    CREATE TRIGGER IF NOT EXISTS notes_au AFTER UPDATE ON notes BEGIN
      INSERT INTO notes_fts(notes_fts, rowid, content, tags) VALUES('delete', old.id, old.content, old.tags);
      INSERT INTO notes_fts(rowid, content, tags) VALUES (new.id, new.content, new.tags);
    END;
  `);
  logger.info({ path: config.dbPath }, 'Database ready');
}

// ─────────────────────────── Conversations ───────────────────────────

const startConvStmt = db.prepare(`INSERT INTO conversations (user_id) VALUES (?)`);
const endConvStmt = db.prepare(`UPDATE conversations SET ended_at = datetime('now') WHERE id = ?`);
const insertMsgStmt = db.prepare(
  `INSERT INTO messages (conversation_id, role, content, tool_name) VALUES (?, ?, ?, ?)`,
);
const conversationHistoryStmt = db.prepare(
  `SELECT role, content FROM messages WHERE conversation_id = ? ORDER BY created_at ASC`,
);

export function startConversation(userId: string): number {
  const result = startConvStmt.run(userId);
  return Number(result.lastInsertRowid);
}

export function endConversation(conversationId: number): void {
  endConvStmt.run(conversationId);
}

export function addMessage(
  conversationId: number,
  role: 'user' | 'assistant' | 'tool',
  content: string,
  toolName: string | null = null,
): void {
  insertMsgStmt.run(conversationId, role, content, toolName);
}

export function getConversationHistory(
  conversationId: number,
): Array<{ role: string; content: string }> {
  return conversationHistoryStmt.all(conversationId) as Array<{ role: string; content: string }>;
}

// ─────────────────────────── Reminders ───────────────────────────

const insertReminderStmt = db.prepare(
  `INSERT INTO reminders (user_id, text, due_at) VALUES (?, ?, ?)`,
);
const listRemindersStmt = db.prepare(
  `SELECT id, text, due_at, done, created_at FROM reminders
   WHERE user_id = ? AND done = 0
   ORDER BY COALESCE(due_at, created_at) ASC
   LIMIT ?`,
);

export function createReminder(userId: string, text: string, dueAt: string | null): number {
  const result = insertReminderStmt.run(userId, text, dueAt);
  return Number(result.lastInsertRowid);
}

export interface Reminder {
  id: number;
  text: string;
  due_at: string | null;
  done: number;
  created_at: string;
}

export function listReminders(userId: string, limit = 10): Reminder[] {
  return listRemindersStmt.all(userId, limit) as Reminder[];
}

// ─────────────────────────── Notes ───────────────────────────

const insertNoteStmt = db.prepare(`INSERT INTO notes (user_id, content, tags) VALUES (?, ?, ?)`);
const searchNotesStmt = db.prepare(
  `SELECT n.id, n.content, n.tags, n.created_at
   FROM notes n
   JOIN notes_fts f ON f.rowid = n.id
   WHERE n.user_id = ? AND notes_fts MATCH ?
   ORDER BY rank
   LIMIT ?`,
);

export function createNote(userId: string, content: string, tags: string[] = []): number {
  const result = insertNoteStmt.run(userId, content, JSON.stringify(tags));
  return Number(result.lastInsertRowid);
}

export interface Note {
  id: number;
  content: string;
  tags: string;
  created_at: string;
}

export function searchNotes(userId: string, query: string, limit = 5): Note[] {
  // Sanitize FTS query — replace special chars with spaces
  const sanitized = query.replace(/['"]/g, ' ').trim();
  if (!sanitized) return [];
  return searchNotesStmt.all(userId, sanitized, limit) as Note[];
}
