import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import bcrypt from "bcryptjs";
import { nanoid } from "nanoid";
import { nowIso } from "../utils/format.js";
import { DbService } from "./database.js";

const ONE_MINUTE_MS = 60_000;

export interface AuthConfig {
  dataDir: string;
  sessionTtlMs: number;
}

interface LoginAttemptState {
  failedTimestamps: number[];
  lockUntil: number;
}

export class AuthService {
  private readonly attempts = new Map<string, LoginAttemptState>();
  private readonly sessionSecret: string;

  constructor(private readonly db: DbService, private readonly config: AuthConfig) {
    this.sessionSecret = this.resolveSessionSecret();
  }

  private resolveSessionSecret(): string {
    if (process.env.SESSION_SECRET && process.env.SESSION_SECRET.trim().length > 0) {
      return process.env.SESSION_SECRET.trim();
    }

    const secretFilePath = join(this.config.dataDir, "session-secret.txt");
    if (existsSync(secretFilePath)) {
      return readFileSync(secretFilePath, "utf8").trim();
    }

    const generated = randomBytes(32).toString("hex");
    writeFileSync(secretFilePath, generated, "utf8");
    return generated;
  }

  bootstrapAdminFromEnv(): void {
    const username = process.env.ADMIN_USERNAME?.trim();
    const passwordFromEnv = process.env.ADMIN_PASSWORD;
    const passwordFile = process.env.ADMIN_PASSWORD_FILE;

    const password = passwordFromEnv && passwordFromEnv.length > 0
      ? passwordFromEnv
      : passwordFile
        ? readFileSync(passwordFile, "utf8").trim()
        : "";

    if (!username || !password) {
      throw new Error("Missing ADMIN_USERNAME or ADMIN_PASSWORD/ADMIN_PASSWORD_FILE. Refusing startup.");
    }

    const passwordHash = bcrypt.hashSync(password, 12);
    this.db.db
      .prepare(
        `
        INSERT INTO admin_user(id, username, password_hash, updated_at)
        VALUES(1, @username, @passwordHash, @updatedAt)
        ON CONFLICT(id) DO UPDATE SET
          username = excluded.username,
          password_hash = excluded.password_hash,
          updated_at = excluded.updated_at
      `
      )
      .run({ username, passwordHash, updatedAt: nowIso() });
  }

  private checkRateLimit(ip: string): { ok: true } | { ok: false; retryAfterSec: number } {
    const now = Date.now();
    const state = this.attempts.get(ip) ?? { failedTimestamps: [], lockUntil: 0 };

    if (state.lockUntil > now) {
      return { ok: false, retryAfterSec: Math.ceil((state.lockUntil - now) / 1000) };
    }

    state.failedTimestamps = state.failedTimestamps.filter((ts) => now - ts <= ONE_MINUTE_MS);
    this.attempts.set(ip, state);
    return { ok: true };
  }

  private noteFailedAttempt(ip: string): void {
    const now = Date.now();
    const state = this.attempts.get(ip) ?? { failedTimestamps: [], lockUntil: 0 };
    state.failedTimestamps = state.failedTimestamps.filter((ts) => now - ts <= ONE_MINUTE_MS);
    state.failedTimestamps.push(now);
    if (state.failedTimestamps.length >= 5) {
      state.lockUntil = now + ONE_MINUTE_MS;
      state.failedTimestamps = [];
    }
    this.attempts.set(ip, state);
  }

  private clearAttempts(ip: string): void {
    this.attempts.delete(ip);
  }

  login(input: { username: string; password: string; ip: string }): { sessionId: string; expiresAt: number } {
    const limited = this.checkRateLimit(input.ip);
    if (!limited.ok) {
      throw new Error(`RATE_LIMIT:${limited.retryAfterSec}`);
    }

    const admin = this.db.db
      .prepare("SELECT username, password_hash as passwordHash FROM admin_user WHERE id = 1")
      .get() as { username: string; passwordHash: string } | undefined;

    if (!admin || admin.username !== input.username || !bcrypt.compareSync(input.password, admin.passwordHash)) {
      this.noteFailedAttempt(input.ip);
      throw new Error("INVALID_CREDENTIALS");
    }

    this.clearAttempts(input.ip);

    const sessionId = nanoid(48);
    const expiresAt = Date.now() + this.config.sessionTtlMs;

    this.db.db
      .prepare(
        "INSERT INTO sessions(id, username, expires_at, created_at) VALUES(@id, @username, @expiresAt, @createdAt)"
      )
      .run({ id: sessionId, username: admin.username, expiresAt, createdAt: Date.now() });

    return { sessionId, expiresAt };
  }

  validateSession(sessionId: string | undefined): { username: string } | null {
    if (!sessionId) {
      return null;
    }
    const row = this.db.db
      .prepare("SELECT username, expires_at as expiresAt FROM sessions WHERE id = ?")
      .get(sessionId) as { username: string; expiresAt: number } | undefined;

    if (!row) {
      return null;
    }
    if (row.expiresAt < Date.now()) {
      this.db.db.prepare("DELETE FROM sessions WHERE id = ?").run(sessionId);
      return null;
    }
    return { username: row.username };
  }

  logout(sessionId: string | undefined): void {
    if (!sessionId) {
      return;
    }
    this.db.db.prepare("DELETE FROM sessions WHERE id = ?").run(sessionId);
  }

  cleanupExpiredSessions(): void {
    this.db.db.prepare("DELETE FROM sessions WHERE expires_at < ?").run(Date.now());
  }

  getThemeMode(): "light" | "dark" | "system" {
    const row = this.db.db
      .prepare("SELECT value FROM app_settings WHERE key = 'theme.mode'")
      .get() as { value: string } | undefined;
    return row?.value === "light" || row?.value === "dark" || row?.value === "system"
      ? row.value
      : "system";
  }

  setThemeMode(mode: "light" | "dark" | "system"): void {
    this.db.db
      .prepare(
        `
        INSERT INTO app_settings(key, value, updated_at)
        VALUES('theme.mode', @value, @updatedAt)
        ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
      `
      )
      .run({ value: mode, updatedAt: nowIso() });
  }
}
