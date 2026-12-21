import {
  LOGIN_FAILURE_WINDOW_MS,
  LOGIN_FAILURES_PER_IP,
  LOGIN_FAILURES_PER_USERNAME,
} from './auth.constants.js';
import { LoginRateLimiter } from './login-rate-limiter.js';

describe('LoginRateLimiter', () => {
  const t0 = 1_000_000;

  it('blocks a username (even a non-existent one) after too many failures', () => {
    const limiter = new LoginRateLimiter();
    for (let i = 0; i < LOGIN_FAILURES_PER_USERNAME; i++) {
      limiter.recordFailure(`10.0.0.${i}`, 'ghost', t0);
    }

    expect(limiter.isBlocked('10.9.9.9', 'ghost', t0)).toBe(true);
    expect(limiter.isBlocked('10.9.9.9', 'someone-else', t0)).toBe(false);
  });

  it('blocks an IP spraying many usernames', () => {
    const limiter = new LoginRateLimiter();
    for (let i = 0; i < LOGIN_FAILURES_PER_IP; i++) {
      limiter.recordFailure('100.64.0.7', `user${i}`, t0);
    }

    expect(limiter.isBlocked('100.64.0.7', 'fresh-name', t0)).toBe(true);
    expect(limiter.isBlocked('100.64.0.8', 'fresh-name', t0)).toBe(false);
  });

  it('unblocks when the window ends', () => {
    const limiter = new LoginRateLimiter();
    for (let i = 0; i < LOGIN_FAILURES_PER_USERNAME; i++) limiter.recordFailure('1.1.1.1', 'miguel', t0);

    expect(limiter.isBlocked('1.1.1.1', 'miguel', t0 + LOGIN_FAILURE_WINDOW_MS - 1)).toBe(true);
    expect(limiter.isBlocked('1.1.1.1', 'miguel', t0 + LOGIN_FAILURE_WINDOW_MS)).toBe(false);
  });

  it('a successful login clears the username counter but not the IP counter', () => {
    const limiter = new LoginRateLimiter();
    for (let i = 0; i < LOGIN_FAILURES_PER_USERNAME - 1; i++) limiter.recordFailure('2.2.2.2', 'miguel', t0);

    limiter.recordSuccess('miguel');
    limiter.recordFailure('2.2.2.2', 'miguel', t0);

    expect(limiter.isBlocked('3.3.3.3', 'miguel', t0)).toBe(false);
  });
});
