import type { AppConfigService } from '../config/app-config.service.js';
import type { BoundedFileReader } from './backup-status.service.js';
import {
  HARDWARE_STALE_AFTER_SECONDS,
  HardwareTelemetryService,
  SMART_STALE_AFTER_SECONDS,
  TelemetryReadError,
  parseHardwareSnapshot,
  parseSmartSnapshot,
  smartStatusForRole,
} from './hardware-telemetry.service.js';

const HW_PATH = '/var/lib/jarvis/hardware-status.json';
const SMART_PATH = '/var/lib/jarvis/smart-status.json';

const VALID_HARDWARE = JSON.stringify({
  version: 1,
  collectedAt: '2026-12-24T17:00:00Z',
  host: {
    cpuUsagePercent: 18.5,
    swap: { totalBytes: 4_000_000_000, usedBytes: 200_000_000, freeBytes: 3_800_000_000, usedPercent: 5.0 },
  },
  disks: [
    {
      path: '/',
      label: 'system',
      mounted: true,
      fsType: 'ext4',
      totalBytes: 100_000,
      usedBytes: 40_000,
      availableBytes: 60_000,
      usedPercent: 40.0,
    },
    {
      path: '/srv/data',
      label: 'data',
      mounted: true,
      fsType: 'ext4',
      totalBytes: 1_000_000,
      usedBytes: 250_000,
      availableBytes: 750_000,
      usedPercent: 25.0,
    },
  ],
  gpu: {
    available: true,
    name: 'NVIDIA GeForce RTX 2060',
    driverVersion: '580.95.05',
    temperatureC: 45,
    utilizationPercent: 12,
    memoryUtilizationPercent: 48,
    vramTotalBytes: 12_884_901_888,
    vramUsedBytes: 6_186_598_400,
    vramFreeBytes: 6_698_303_488,
    vramUsedPercent: 48.0,
    powerDrawWatts: 34.2,
    powerLimitWatts: 184.0,
    fanSpeedPercent: 30,
    pstate: 'P8',
    processes: [{ pid: 1234, name: 'ollama', usedVramBytes: 5_800_000_000 }],
  },
  temperatures: {
    cpuC: 46.5,
    sensors: [{ chip: 'k10temp-pci-00c3', label: 'Tctl', currentC: 46.5, highC: 70.0, critC: 95.0 }],
  },
});

const VALID_SMART = JSON.stringify({
  version: 1,
  collectedAt: '2026-12-24T16:45:00Z',
  disks: [
    {
      name: 'data',
      label: 'JARVIS_DATA',
      mountPoint: '/srv/data',
      byId: 'ata-ST1000LM048-2E7172_ZDEDMHS5',
      model: 'ST1000LM048-2E7172',
      serial: 'ZDEDMHS5',
      protocol: 'sata',
      powerMode: 'active',
      health: 'passed',
      temperatureC: 35,
      powerOnHours: 1200,
      wearPercent: null,
      reallocatedSectors: 0,
      pendingSectors: 0,
      mediaErrors: null,
    },
  ],
});

function makeService(files: Record<string, string | Error>) {
  const reader: BoundedFileReader = {
    read: vi.fn((path: string) => {
      const entry = files[path];
      if (!entry) {
        const err = new Error(`ENOENT: ${path}`) as NodeJS.ErrnoException;
        err.code = 'ENOENT';
        return Promise.reject(err);
      }
      if (entry instanceof Error) return Promise.reject(entry);
      return Promise.resolve(entry);
    }),
  };
  const service = new HardwareTelemetryService(
    { hardwareStatusPath: HW_PATH, smartStatusPath: SMART_PATH } as AppConfigService,
    reader,
  );
  return { service, reader };
}

describe('parseHardwareSnapshot', () => {
  it('parses a valid hardware snapshot and strips unknown fields', () => {
    const parsed = parseHardwareSnapshot(VALID_HARDWARE);
    expect(parsed.collectedAt).toBe('2026-12-24T17:00:00.000Z');
    expect(parsed.host.cpuUsagePercent).toBe(18.5);
    expect(parsed.disks).toHaveLength(2);
    expect(parsed.gpu).toMatchObject({ available: true, name: 'NVIDIA GeForce RTX 2060', temperatureC: 45 });
    expect(parsed.temperatures).toMatchObject({ cpuC: 46.5 });
  });

  it('rejects invalid JSON or traversal paths', () => {
    expect(() => parseHardwareSnapshot('{bad')).toThrow(TelemetryReadError);
    expect(() =>
      parseHardwareSnapshot(
        JSON.stringify({
          collectedAt: '2026-12-24T17:00:00Z',
          disks: [{ path: '/srv/../etc', label: 'bad', mounted: true, fsType: null, totalBytes: 1, usedBytes: 0, availableBytes: 1, usedPercent: 0 }],
          gpu: { available: false, reason: 'none' },
        }),
      ),
    ).toThrow(TelemetryReadError);
  });
});

describe('parseSmartSnapshot', () => {
  it('parses a valid SMART snapshot', () => {
    const parsed = parseSmartSnapshot(VALID_SMART);
    expect(parsed.collectedAt).toBe('2026-12-24T16:45:00.000Z');
    expect(parsed.disks[0]).toMatchObject({
      name: 'data',
      health: 'passed',
      protocol: 'sata',
      serial: 'ZDEDMHS5',
    });
  });

  it('rejects malformed SMART JSON', () => {
    expect(() => parseSmartSnapshot('{"disks": "not-an-array"}')).toThrow(TelemetryReadError);
  });
});

describe('HardwareTelemetryService', () => {
  it('reports fresh hardware and SMART status and computes staleness accurately', async () => {
    const { service } = makeService({ [HW_PATH]: VALID_HARDWARE, [SMART_PATH]: VALID_SMART });
    const now = new Date('2026-12-24T17:00:30Z');

    const hw = await service.hardware(now);
    expect(hw).toMatchObject({ available: true, ageSeconds: 30, stale: false });

    const smart = await service.smart(now);
    expect(smart).toMatchObject({ available: true, ageSeconds: 930, stale: false });

    const later = new Date('2026-12-24T19:30:00Z');
    expect(await service.hardware(later)).toMatchObject({
      available: true,
      stale: true,
      ageSeconds: expect.any(Number),
    });
    expect(await service.smart(later)).toMatchObject({
      available: true,
      stale: true,
      ageSeconds: expect.any(Number),
    });
    expect(HARDWARE_STALE_AFTER_SECONDS).toBe(120);
    expect(SMART_STALE_AFTER_SECONDS).toBe(7_200);
  });

  it('reports missing files as unavailable without leaking absolute paths', async () => {
    const { service } = makeService({});
    const view = await service.viewFor('admin');

    expect(view.hardware).toEqual({ available: false, reason: expect.stringContaining('not found') });
    expect(view.smart).toEqual({ available: false, reason: expect.stringContaining('not found') });
    expect(JSON.stringify(view)).not.toContain('/var/lib/jarvis');
  });

  it('redacts hardware serial and byId from SMART entries for non-admin roles', async () => {
    const { service } = makeService({ [HW_PATH]: VALID_HARDWARE, [SMART_PATH]: VALID_SMART });
    const now = new Date('2026-12-24T17:00:30Z');

    const admin = await service.viewFor('admin', now);
    const member = await service.viewFor('member', now);

    expect(admin.smart.available && admin.smart.disks[0]?.serial).toBe('ZDEDMHS5');
    expect(admin.smart.available && admin.smart.disks[0]?.byId).toBe('ata-ST1000LM048-2E7172_ZDEDMHS5');

    expect(member.smart.available && member.smart.disks[0]?.serial).toBeNull();
    expect(member.smart.available && member.smart.disks[0]?.byId).toBeNull();
    expect(member.smart.available && member.smart.disks[0]?.health).toBe('passed');
    expect(JSON.stringify(member)).not.toContain('ZDEDMHS5');
  });

  it('smartStatusForRole passes unavailable status unchanged', () => {
    const missing = { available: false as const, reason: 'missing' };
    expect(smartStatusForRole(missing, 'member')).toBe(missing);
  });
});
