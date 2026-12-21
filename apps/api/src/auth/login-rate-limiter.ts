import { Injectable } from '@nestjs/common';
import {
  LOGIN_FAILURE_WINDOW_MS,
  LOGIN_FAILURES_PER_IP,
  LOGIN_FAILURES_PER_USERNAME,
} from './auth.constants.js';

interface Window {
  failures: number;
  resetAt: number;
}

const MAX_TRACKED_KEYS = 10_000;

/**
 * Fixed-window counter of failed logins per IP and per username (existing or not), in memory.
 * Complements the persistent per-account lock; a restart resets it, which is acceptable for a
 * single-instance homelab API.
 */
@Injectable()
export class LoginRateLimiter {
  private readonly windows = new Map<string, Window>();

  isBlocked(ip: string, username: string, now = Date.now()): boolean {
    return (
      this.failures(`ip:${ip}`, now) >= LOGIN_FAILURES_PER_IP ||
      this.failures(`user:${username}`, now) >= LOGIN_FAILURES_PER_USERNAME
    );
  }

  recordFailure(ip: string, username: string, now = Date.now()): void {
    this.increment(`ip:${ip}`, now);
    this.increment(`user:${username}`, now);
  }

  /** A successful login clears the username counter (not the IP one). */
  recordSuccess(username: string): void {
    this.windows.delete(`user:${username}`);
  }

  private failures(key: string, now: number): number {
    const window = this.windows.get(key);
    if (!window) return 0;
    if (window.resetAt <= now) {
      this.windows.delete(key);
      return 0;
    }
    return window.failures;
  }

  private increment(key: string, now: number): void {
    if (this.windows.size >= MAX_TRACKED_KEYS) this.evictExpired(now);
    const current = this.failures(key, now);
    const existing = this.windows.get(key);
    this.windows.set(key, {
      failures: current + 1,
      resetAt: existing?.resetAt ?? now + LOGIN_FAILURE_WINDOW_MS,
    });
  }

  private evictExpired(now: number): void {
    for (const [key, window] of this.windows) {
      if (window.resetAt <= now) this.windows.delete(key);
    }
    // Still full (attack with many keys): drop the oldest entries rather than grow unbounded.
    for (const key of this.windows.keys()) {
      if (this.windows.size < MAX_TRACKED_KEYS) break;
      this.windows.delete(key);
    }
  }
}
