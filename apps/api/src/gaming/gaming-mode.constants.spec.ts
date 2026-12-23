import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  GAMING_MODE_PAUSED_CONTAINERS,
  isGamingModePausedWarning,
  parseGamingUnitStatus,
} from './gaming-mode.constants.js';

/**
 * infra/ansible is outside this package: parse the role defaults (simple YAML list) instead of
 * importing them. The API list must stay identical to what the host actually stops.
 */
function ansibleStopContainers(): string[] {
  const defaultsPath = join(
    dirname(fileURLToPath(import.meta.url)),
    '../../../../infra/ansible/roles/gaming/defaults/main.yml',
  );
  const source = readFileSync(defaultsPath, 'utf8').replace(/\r\n/g, '\n');
  const block = /^gaming_stop_containers:\n((?:[ ]{2}- .+\n)+)/m.exec(source)?.[1] ?? '';
  return [...block.matchAll(/^[ ]{2}- ([a-z0-9-]+)$/gm)].map((m) => m[1]!);
}

describe('Gaming Mode constants', () => {
  it('paused containers match gaming_stop_containers of the Ansible role exactly', () => {
    const fromAnsible = ansibleStopContainers();
    expect(fromAnsible.length).toBeGreaterThan(0);
    expect([...GAMING_MODE_PAUSED_CONTAINERS].sort()).toEqual([...fromAnsible].sort());
    // Gaming Mode never stops the core stack (api/postgres) nor Home Assistant / ntfy.
    expect(fromAnsible.some((c) => /^jarvis-(core|home|notify)-/.test(c))).toBe(false);
  });

  it('parses systemctl is-active output defensively', () => {
    expect(parseGamingUnitStatus('active\n')).toEqual({ active: true, state: 'active' });
    expect(parseGamingUnitStatus('activating')).toEqual({ active: true, state: 'activating' });
    expect(parseGamingUnitStatus('inactive\n')).toEqual({ active: false, state: 'inactive' });
    expect(parseGamingUnitStatus('')).toEqual({ active: false, state: 'unknown' });
    expect(parseGamingUnitStatus('<b>active</b>')).toEqual({ active: false, state: 'unknown' });
  });

  it('only silences "exited" warnings of the containers Gaming Mode stops', () => {
    expect(isGamingModePausedWarning('Container jarvis-ai-ollama-1 is exited')).toBe(true);
    expect(isGamingModePausedWarning('Container jarvis-ai-ollama-1 is unhealthy')).toBe(false);
    expect(isGamingModePausedWarning('Container jarvis-core-api-1 is exited')).toBe(false);
    expect(isGamingModePausedWarning('Container jarvis-ai-ollama-1 is exited (extra)')).toBe(false);
  });
});
