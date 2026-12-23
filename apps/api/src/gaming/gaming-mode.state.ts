import { Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { HostAgentClient } from '../integrations/agent/host-agent.client.js';
import { parseGamingUnitStatus, type GamingUnitStatus } from './gaming-mode.constants.js';

/** How long a known Gaming Mode state is trusted before asking jarvis-agent again. */
export const GAMING_STATE_TTL_MS = 30_000;
/** Upper bound for the lazy refresh: it sits in front of every local LLM request. */
export const GAMING_STATUS_TIMEOUT_MS = 3_000;

interface CachedState {
  active: boolean;
  at: number;
}

/**
 * Whether Gaming Mode is active (ADR-0017), as seen by the API.
 * - gaming.start / gaming.stop set it immediately after the agent accepted the action.
 * - Otherwise it is refreshed lazily from `gaming:status` (systemctl is-active, read-only) with a
 *   30 s TTL, so a session ended from the TV (Steam closed) is noticed within the TTL.
 * - Any failure (agent not configured, socket down, unexpected answer) counts as "not active" and is
 *   cached for the TTL too, so a broken agent never adds latency to every chat request.
 */
@Injectable()
export class GamingModeStateService {
  private readonly logger = new Logger(GamingModeStateService.name);
  private cached: CachedState | null = null;
  private inflight: Promise<boolean> | null = null;
  /** Bumped on every record(): a refresh started earlier must not overwrite a newer known state. */
  private generation = 0;
  /** Clock, replaceable in tests. */
  now: () => number = () => Date.now();

  constructor(private readonly agent: HostAgentClient) {}

  /** Records a state known from a successful gaming.start / gaming.stop / gaming.status. */
  record(active: boolean): void {
    this.generation += 1;
    this.cached = { active, at: this.now() };
  }

  async isActive(): Promise<boolean> {
    if (this.cached && this.now() - this.cached.at < GAMING_STATE_TTL_MS) return this.cached.active;
    if (!this.agent.configured) {
      this.record(false);
      return false;
    }
    // Concurrent requests share one agent round-trip.
    this.inflight ??= this.refresh().finally(() => {
      this.inflight = null;
    });
    return this.inflight;
  }

  /** Asks jarvis-agent for the unit state. Throws on agent errors (callers decide what that means). */
  async fetchStatus(requestId: string, signal?: AbortSignal): Promise<GamingUnitStatus> {
    const result = await this.agent.execute('gaming:status', requestId, signal);
    const status = parseGamingUnitStatus(result.stdout);
    this.record(status.active);
    return status;
  }

  private async refresh(): Promise<boolean> {
    const startedAt = this.generation;
    let active = false;
    try {
      const result = await this.agent.execute(
        'gaming:status',
        `gaming-state-${randomUUID()}`,
        AbortSignal.timeout(GAMING_STATUS_TIMEOUT_MS),
      );
      active = parseGamingUnitStatus(result.stdout).active;
    } catch (error) {
      this.logger.warn(
        `Gaming Mode status unavailable, assuming inactive: ${error instanceof Error ? error.message : 'unknown'}`,
      );
    }
    // gaming.start/stop answered meanwhile: their state is newer than this query.
    if (this.generation !== startedAt && this.cached) return this.cached.active;
    this.record(active);
    return active;
  }
}
