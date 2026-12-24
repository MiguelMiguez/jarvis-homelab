/**
 * Short notification chime synthesized with the Web Audio API (no audio assets). Browser autoplay
 * policies block audio until the user interacts with the page, so `installAudioUnlock()` resumes
 * the shared context on the first pointerdown/keydown; until then chimes fail silently.
 */

type AudioContextConstructor = new () => AudioContext;

interface ChimeTone {
  frequency: number;
  /** Seconds after the chime starts. */
  offset: number;
  duration: number;
}

const CHIME_TONES: readonly ChimeTone[] = [
  { frequency: 880, offset: 0, duration: 0.18 },
  { frequency: 1318.5, offset: 0.14, duration: 0.26 },
];
const PEAK_GAIN = 0.08;
const ATTACK_S = 0.015;
const MIN_GAIN = 0.0001;

let sharedContext: AudioContext | null = null;
let unlockInstalled = false;

function getAudioContextConstructor(): AudioContextConstructor | null {
  if (typeof window === 'undefined') return null;
  const legacy = (window as Window & { webkitAudioContext?: AudioContextConstructor }).webkitAudioContext;
  return typeof AudioContext !== 'undefined' ? AudioContext : (legacy ?? null);
}

/** Lazily creates the shared AudioContext; null if unsupported or creation fails. */
function getContext(): AudioContext | null {
  if (sharedContext && sharedContext.state !== 'closed') return sharedContext;
  const Ctor = getAudioContextConstructor();
  if (!Ctor) return null;
  try {
    sharedContext = new Ctor();
    return sharedContext;
  } catch {
    return null;
  }
}

const RESUME_TIMEOUT_MS = 250;

/**
 * Resolves true when the context is running. While autoplay-blocked, resume() stays pending until
 * a user gesture, so it is raced against a short timeout to avoid a delayed, out-of-context chime.
 */
async function ensureRunning(context: AudioContext): Promise<boolean> {
  if (isRunning(context)) return true;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      context.resume(),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, RESUME_TIMEOUT_MS);
      }),
    ]);
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
  return isRunning(context);
}

/** Reads the live state (TS narrows `state` across awaits otherwise). */
function isRunning(context: AudioContext): boolean {
  return context.state === 'running';
}

function scheduleTone(context: AudioContext, tone: ChimeTone, startAt: number): void {
  const oscillator = context.createOscillator();
  const gain = context.createGain();
  const start = startAt + tone.offset;
  const end = start + tone.duration;

  oscillator.type = 'sine';
  oscillator.frequency.setValueAtTime(tone.frequency, start);
  gain.gain.setValueAtTime(MIN_GAIN, start);
  gain.gain.exponentialRampToValueAtTime(PEAK_GAIN, start + ATTACK_S);
  gain.gain.exponentialRampToValueAtTime(MIN_GAIN, end);

  oscillator.connect(gain);
  gain.connect(context.destination);
  oscillator.onended = () => {
    oscillator.disconnect();
    gain.disconnect();
  };
  oscillator.start(start);
  oscillator.stop(end + 0.02);
}

/** Plays two soft sine tones. Never throws; does nothing if audio is unavailable or blocked. */
export async function playNotificationChime(): Promise<void> {
  try {
    const context = getContext();
    if (!context || !(await ensureRunning(context))) return;
    const now = context.currentTime;
    for (const tone of CHIME_TONES) scheduleTone(context, tone, now);
  } catch {
    /* audio is best-effort */
  }
}

/**
 * Registers one-time pointerdown/keydown listeners that create/resume the shared context inside a
 * user gesture, so later (non-gesture) chimes are allowed. Idempotent; no-op outside the browser.
 */
export function installAudioUnlock(): void {
  if (unlockInstalled || typeof window === 'undefined' || !getAudioContextConstructor()) return;
  unlockInstalled = true;

  const unlock = () => {
    window.removeEventListener('pointerdown', unlock, true);
    window.removeEventListener('keydown', unlock, true);
    const context = getContext();
    if (context && context.state !== 'running') void context.resume().catch(() => undefined);
  };
  window.addEventListener('pointerdown', unlock, { capture: true, passive: true });
  window.addEventListener('keydown', unlock, { capture: true });
}
