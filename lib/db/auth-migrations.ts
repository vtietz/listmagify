/**
 * Auth Database Migrations
 *
 * Each migration should be additive and idempotent where possible.
 * Version numbers must be unique and sequential.
 */

import type { Migration } from './migrations';

/**
 * Migrations for the auth token database.
 *
 * Version 1 represents the initial schema for encrypted token storage.
 */
export const authMigrations: Migration[] = [
  {
    version: 1,
    name: 'create_user_tokens',
    sql: `
      CREATE TABLE IF NOT EXISTS user_tokens (
        user_id TEXT NOT NULL,
        provider TEXT NOT NULL CHECK(provider IN ('spotify','tidal')),
        access_token TEXT NOT NULL,
        refresh_token TEXT NOT NULL,
        access_token_expires INTEGER,
        status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','needs_reauth','revoked')),
        is_byok INTEGER NOT NULL DEFAULT 0,
        byok_client_id TEXT,
        byok_client_secret TEXT,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY(user_id, provider)
      );
    `,
  },
  {
    version: 2,
    name: 'add_reauth_notification_columns',
    sql: `
      -- Encrypted provider account email, used only to tell the user that
      -- background sync stopped because their authorization is gone.
      ALTER TABLE user_tokens ADD COLUMN email TEXT;
      -- Set once the re-auth email went out; cleared when fresh tokens are stored.
      ALTER TABLE user_tokens ADD COLUMN reauth_notified_at TEXT;
    `,
  },
  {
    version: 3,
    name: 'create_quota_blocks',
    sql: `
      -- Endpoints whose request quota is used up, shared by web server and sync worker
      CREATE TABLE IF NOT EXISTS quota_blocks (
        app_key TEXT NOT NULL,
        quota_key TEXT NOT NULL,
        blocked_until INTEGER NOT NULL,
        PRIMARY KEY(app_key, quota_key)
      );
    `,
  },
  {
    version: 4,
    name: 'create_request_budgets',
    sql: `
      -- Requests each API key may send right now, shared by web server and sync worker
      CREATE TABLE IF NOT EXISTS request_budgets (
        credential_key TEXT PRIMARY KEY,
        available REAL NOT NULL,
        refilled_at INTEGER NOT NULL
      );
    `,
  },
];
