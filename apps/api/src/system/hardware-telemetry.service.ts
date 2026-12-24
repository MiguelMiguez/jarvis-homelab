import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { AppConfigService } from '../config/app-config.service.js';
import type { UserRole } from '../generated/prisma/client.js';
import type { BoundedFileReader } from './backup-status.service.js';

/** Telemetry JSON files are ~2-5 KiB; anything above 64 KiB is unexpected. */
export const TELEMETRY_MAX_BYTES = 65_536;
/** Collector refreshes every 15 s; older than 2 min means the collector stopped. */
export const HARDWARE_STALE_AFTER_SECONDS = 120;
/** SMART timer runs every 30 min; older than 2 h means recent runs failed. */
export const SMART_STALE_AFTER_SECONDS = 2 * 3_600;

const MAX_DISKS = 32;
const MAX_GPU_PROCESSES = 10;
const MAX_SENSORS = 16;
const UTC_TIMESTAMP_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,9})?Z$/;
const MOUNT_PATH_PATTERN = /^\/[^\0]{0,255}$/;

export interface HostSwapMetrics {
  totalBytes: number;
  usedBytes: number;
  freeBytes: number;
  usedPercent: number;
}

export interface HostDiskSnapshot {
  path: string;
  label: string;
  mounted: boolean;
  fsType: string | null;
  totalBytes: number;
  usedBytes: number;
  availableBytes: number;
  usedPercent: number;
}

export interface GpuProcessInfo {
  pid: number;
  name: string;
  usedVramBytes: number;
}

export interface GpuMetrics {
  name: string;
  driverVersion: string;
  temperatureC: number | null;
  utilizationPercent: number | null;
  memoryUtilizationPercent: number | null;
  vramTotalBytes: number;
  vramUsedBytes: number;
  vramFreeBytes: number;
  vramUsedPercent: number;
  powerDrawWatts: number | null;
  powerLimitWatts: number | null;
  fanSpeedPercent: number | null;
  pstate: string | null;
  processes: GpuProcessInfo[];
}

export type GpuSnapshot = ({ available: true } & GpuMetrics) | { available: false; reason: string };

export interface TemperatureSensor {
  chip: string;
  label: string;
  currentC: number;
  highC: number | null;
  critC: number | null;
}

export interface TemperaturesSnapshot {
  cpuC: number | null;
  sensors: TemperatureSensor[];
}

export interface HardwareSnapshot {
  collectedAt: string;
  host: {
    cpuUsagePercent: number | null;
    swap: HostSwapMetrics | null;
  };
  disks: HostDiskSnapshot[];
  gpu: GpuSnapshot;
  temperatures: TemperaturesSnapshot;
}

export type HardwareStatus =
  | ({ available: true } & HardwareSnapshot & { ageSeconds: number; stale: boolean })
  | { available: false; reason: string };

export type SmartProtocol = 'nvme' | 'sata' | 'unknown';
export type SmartPowerMode = 'active' | 'standby' | 'unknown';
export type SmartHealth = 'passed' | 'failed' | 'standby' | 'unknown';

export interface SmartDiskStatus {
  name: string;
  label: string;
  mountPoint: string | null;
  byId: string | null;
  model: string | null;
  serial: string | null;
  protocol: SmartProtocol;
  powerMode: SmartPowerMode;
  health: SmartHealth;
  temperatureC: number | null;
  powerOnHours: number | null;
  wearPercent: number | null;
  reallocatedSectors: number | null;
  pendingSectors: number | null;
  mediaErrors: number | null;
}

export interface SmartSnapshot {
  collectedAt: string;
  disks: SmartDiskStatus[];
}

export type SmartStatus =
  | ({ available: true } & SmartSnapshot & { ageSeconds: number; stale: boolean })
  | { available: false; reason: string };

export interface HardwareTelemetryView {
  checkedAt: string;
  hardware: HardwareStatus;
  smart: SmartStatus;
}

export const TELEMETRY_FILE_READER = Symbol('TELEMETRY_FILE_READER');

export class TelemetryReadError extends Error {
  constructor(readonly reason: string) {
    super(reason);
    this.name = 'TelemetryReadError';
  }
}

export const nodeTelemetryFileReader: BoundedFileReader = {
  async read(path, maxBytes) {
    const handle = await open(path, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0) | (constants.O_NOFOLLOW ?? 0));
    try {
      const stat = await handle.stat();
      if (!stat.isFile()) throw new TelemetryReadError('telemetry status path is not a regular file');
      if (stat.size > maxBytes) throw new TelemetryReadError('telemetry status file is too large');
      const buffer = Buffer.alloc(maxBytes + 1);
      const { bytesRead } = await handle.read(buffer, 0, maxBytes + 1, 0);
      if (bytesRead > maxBytes) throw new TelemetryReadError('telemetry status file is too large');
      return buffer.subarray(0, bytesRead).toString('utf8');
    } finally {
      await handle.close();
    }
  },
};

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isFiniteNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isNonNegNum = (v: unknown): v is number => isFiniteNum(v) && v >= 0;
const isNonNegInt = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;

function optionalNum(v: unknown, min: number, max: number): number | null {
  if (v === null || v === undefined) return null;
  if (!isFiniteNum(v) || v < min || v > max) return null;
  return v;
}

function optionalInt(v: unknown, min: number, max: number): number | null {
  if (v === null || v === undefined) return null;
  if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < min || v > max) return null;
  return v;
}

function optionalStr(v: unknown, maxLen: number): string | null {
  if (typeof v !== 'string') return null;
  const trimmed = v.trim();
  return trimmed.length > 0 ? trimmed.slice(0, maxLen) : null;
}

function parseUtcTimestamp(raw: unknown, invalid: TelemetryReadError): string {
  if (typeof raw !== 'string' || !UTC_TIMESTAMP_PATTERN.test(raw)) throw invalid;
  const ms = Date.parse(raw);
  if (Number.isNaN(ms)) throw invalid;
  return new Date(ms).toISOString();
}

function parseSwap(raw: unknown): HostSwapMetrics | null {
  if (!isRecord(raw)) return null;
  const { totalBytes, usedBytes, freeBytes, usedPercent } = raw;
  if (!isNonNegNum(totalBytes) || !isNonNegNum(usedBytes) || !isNonNegNum(freeBytes) || !isNonNegNum(usedPercent)) {
    return null;
  }
  return { totalBytes, usedBytes, freeBytes, usedPercent: Math.min(100, usedPercent) };
}

function parseDisks(raw: unknown, invalid: TelemetryReadError): HostDiskSnapshot[] {
  if (!Array.isArray(raw)) throw invalid;
  const out: HostDiskSnapshot[] = [];
  for (const item of raw.slice(0, MAX_DISKS)) {
    if (!isRecord(item)) throw invalid;
    const { path, label, mounted, fsType, totalBytes, usedBytes, availableBytes, usedPercent } = item;
    if (
      typeof path !== 'string' ||
      !MOUNT_PATH_PATTERN.test(path) ||
      path.split('/').some((seg) => seg === '..') ||
      typeof label !== 'string' ||
      typeof mounted !== 'boolean' ||
      !isNonNegNum(totalBytes) ||
      !isNonNegNum(usedBytes) ||
      !isNonNegNum(availableBytes) ||
      !isNonNegNum(usedPercent)
    ) {
      throw invalid;
    }
    out.push({
      path,
      label: label.trim().slice(0, 64) || path,
      mounted,
      fsType: optionalStr(fsType, 32),
      totalBytes,
      usedBytes,
      availableBytes,
      usedPercent: Math.min(100, usedPercent),
    });
  }
  return out;
}

function parseGpu(raw: unknown, invalid: TelemetryReadError): GpuSnapshot {
  if (!isRecord(raw) || typeof raw.available !== 'boolean') throw invalid;
  if (!raw.available) {
    return { available: false, reason: optionalStr(raw.reason, 160) ?? 'GPU unavailable on host' };
  }
  const { name, driverVersion, vramTotalBytes, vramUsedBytes, vramFreeBytes, vramUsedPercent } = raw;
  if (
    typeof name !== 'string' ||
    typeof driverVersion !== 'string' ||
    !isNonNegNum(vramTotalBytes) ||
    !isNonNegNum(vramUsedBytes) ||
    !isNonNegNum(vramFreeBytes) ||
    !isNonNegNum(vramUsedPercent)
  ) {
    throw invalid;
  }
  const processes: GpuProcessInfo[] = [];
  if (Array.isArray(raw.processes)) {
    for (const p of raw.processes.slice(0, MAX_GPU_PROCESSES)) {
      if (!isRecord(p) || !isNonNegInt(p.pid) || typeof p.name !== 'string' || !isNonNegNum(p.usedVramBytes)) continue;
      processes.push({ pid: p.pid, name: p.name.trim().slice(0, 64) || 'unknown', usedVramBytes: p.usedVramBytes });
    }
  }
  return {
    available: true,
    name: name.trim().slice(0, 128) || 'NVIDIA GPU',
    driverVersion: driverVersion.trim().slice(0, 64) || 'unknown',
    temperatureC: optionalInt(raw.temperatureC, -40, 150),
    utilizationPercent: optionalInt(raw.utilizationPercent, 0, 100),
    memoryUtilizationPercent: optionalInt(raw.memoryUtilizationPercent, 0, 100),
    vramTotalBytes,
    vramUsedBytes,
    vramFreeBytes,
    vramUsedPercent: Math.min(100, vramUsedPercent),
    powerDrawWatts: optionalNum(raw.powerDrawWatts, 0, 2_000),
    powerLimitWatts: optionalNum(raw.powerLimitWatts, 0, 2_000),
    fanSpeedPercent: optionalInt(raw.fanSpeedPercent, 0, 100),
    pstate: optionalStr(raw.pstate, 16),
    processes,
  };
}

function parseTemperatures(raw: unknown): TemperaturesSnapshot {
  if (!isRecord(raw)) return { cpuC: null, sensors: [] };
  const sensors: TemperatureSensor[] = [];
  if (Array.isArray(raw.sensors)) {
    for (const s of raw.sensors.slice(0, MAX_SENSORS)) {
      if (!isRecord(s) || typeof s.chip !== 'string' || typeof s.label !== 'string' || !isFiniteNum(s.currentC)) continue;
      if (s.currentC < -40 || s.currentC > 150) continue;
      sensors.push({
        chip: s.chip.trim().slice(0, 64),
        label: s.label.trim().slice(0, 64),
        currentC: s.currentC,
        highC: optionalNum(s.highC, -40, 200),
        critC: optionalNum(s.critC, -40, 200),
      });
    }
  }
  return {
    cpuC: optionalNum(raw.cpuC, -40, 150),
    sensors,
  };
}

/** Validates and whitelists fields from hardware-status.json written by the host. */
export function parseHardwareSnapshot(raw: string): HardwareSnapshot {
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    throw new TelemetryReadError('hardware telemetry file is not valid JSON');
  }
  const invalid = new TelemetryReadError('hardware telemetry file has an unexpected format');
  if (!isRecord(json)) throw invalid;
  const collectedAt = parseUtcTimestamp(json.collectedAt, invalid);
  const hostRaw = isRecord(json.host) ? json.host : {};
  return {
    collectedAt,
    host: {
      cpuUsagePercent: optionalNum(hostRaw.cpuUsagePercent, 0, 100),
      swap: parseSwap(hostRaw.swap),
    },
    disks: parseDisks(json.disks, invalid),
    gpu: parseGpu(json.gpu, invalid),
    temperatures: parseTemperatures(json.temperatures),
  };
}

const SMART_PROTOCOLS = new Set<SmartProtocol>(['nvme', 'sata', 'unknown']);
const SMART_POWER_MODES = new Set<SmartPowerMode>(['active', 'standby', 'unknown']);
const SMART_HEALTHS = new Set<SmartHealth>(['passed', 'failed', 'standby', 'unknown']);

/** Validates and whitelists fields from smart-status.json written by the host. */
export function parseSmartSnapshot(raw: string): SmartSnapshot {
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    throw new TelemetryReadError('SMART status file is not valid JSON');
  }
  const invalid = new TelemetryReadError('SMART status file has an unexpected format');
  if (!isRecord(json) || !Array.isArray(json.disks)) throw invalid;
  const collectedAt = parseUtcTimestamp(json.collectedAt, invalid);
  const disks: SmartDiskStatus[] = [];
  for (const d of json.disks.slice(0, MAX_DISKS)) {
    if (!isRecord(d) || typeof d.name !== 'string' || typeof d.label !== 'string') throw invalid;
    const protocol = SMART_PROTOCOLS.has(d.protocol as SmartProtocol) ? (d.protocol as SmartProtocol) : 'unknown';
    const powerMode = SMART_POWER_MODES.has(d.powerMode as SmartPowerMode) ? (d.powerMode as SmartPowerMode) : 'unknown';
    const health = SMART_HEALTHS.has(d.health as SmartHealth) ? (d.health as SmartHealth) : 'unknown';
    const mountPoint =
      typeof d.mountPoint === 'string' && MOUNT_PATH_PATTERN.test(d.mountPoint) && !d.mountPoint.split('/').includes('..')
        ? d.mountPoint
        : null;
    disks.push({
      name: d.name.trim().slice(0, 32) || 'disk',
      label: d.label.trim().slice(0, 64) || d.name.trim().slice(0, 32),
      mountPoint,
      byId: optionalStr(d.byId, 160),
      model: optionalStr(d.model, 128),
      serial: optionalStr(d.serial, 64),
      protocol,
      powerMode,
      health,
      temperatureC: optionalInt(d.temperatureC, -40, 150),
      powerOnHours: optionalInt(d.powerOnHours, 0, 10_000_000),
      wearPercent: optionalInt(d.wearPercent, 0, 100),
      reallocatedSectors: optionalInt(d.reallocatedSectors, 0, 10_000_000),
      pendingSectors: optionalInt(d.pendingSectors, 0, 10_000_000),
      mediaErrors: optionalInt(d.mediaErrors, 0, 10_000_000),
    });
  }
  return { collectedAt, disks };
}

/** Redacts hardware serial numbers and /dev/disk/by-id identifiers for non-admin roles. */
export function smartStatusForRole(status: SmartStatus, role: UserRole): SmartStatus {
  if (!status.available || role === 'admin') return status;
  return {
    ...status,
    disks: status.disks.map((d) => ({ ...d, byId: null, serial: null })),
  };
}

function readFailureReason(error: unknown, kind: 'hardware' | 'SMART'): string {
  if (error instanceof TelemetryReadError) return error.reason;
  const code = (error as NodeJS.ErrnoException | undefined)?.code;
  const label = kind === 'hardware' ? 'hardware telemetry' : 'SMART status';
  switch (code) {
    case 'ENOENT':
      return `${label} file not found (monitoring role not applied yet or status directory not mounted)`;
    case 'EACCES':
    case 'EPERM':
      return `${label} file is not readable by the API`;
    case 'EISDIR':
    case 'ELOOP':
      return `${label} path is not a regular file`;
    default:
      return `${label} file could not be read`;
  }
}

/**
 * Read-only host hardware & SMART telemetry (L0). Reads atomic JSON files written by the host
 * monitoring role (Ansible `roles/monitoring`) over the read-only `/var/lib/jarvis:ro` bind mount.
 * Never throws: failures are reported as `{ available: false, reason }`.
 */
@Injectable()
export class HardwareTelemetryService {
  private readonly logger = new Logger(HardwareTelemetryService.name);

  constructor(
    private readonly config: AppConfigService,
    @Inject(TELEMETRY_FILE_READER) private readonly reader: BoundedFileReader,
  ) {}

  async hardware(now = new Date()): Promise<HardwareStatus> {
    let snapshot: HardwareSnapshot;
    try {
      snapshot = parseHardwareSnapshot(await this.reader.read(this.config.hardwareStatusPath, TELEMETRY_MAX_BYTES));
    } catch (error) {
      const reason = readFailureReason(error, 'hardware');
      if ((error as NodeJS.ErrnoException | undefined)?.code !== 'ENOENT') {
        this.logger.warn(`Hardware telemetry unavailable: ${reason}`);
      }
      return { available: false, reason };
    }
    const ageSeconds = Math.max(0, Math.floor((now.getTime() - Date.parse(snapshot.collectedAt)) / 1000));
    return {
      available: true,
      ...snapshot,
      ageSeconds,
      stale: ageSeconds > HARDWARE_STALE_AFTER_SECONDS,
    };
  }

  async smart(now = new Date()): Promise<SmartStatus> {
    let snapshot: SmartSnapshot;
    try {
      snapshot = parseSmartSnapshot(await this.reader.read(this.config.smartStatusPath, TELEMETRY_MAX_BYTES));
    } catch (error) {
      const reason = readFailureReason(error, 'SMART');
      if ((error as NodeJS.ErrnoException | undefined)?.code !== 'ENOENT') {
        this.logger.warn(`SMART status unavailable: ${reason}`);
      }
      return { available: false, reason };
    }
    const ageSeconds = Math.max(0, Math.floor((now.getTime() - Date.parse(snapshot.collectedAt)) / 1000));
    return {
      available: true,
      ...snapshot,
      ageSeconds,
      stale: ageSeconds > SMART_STALE_AFTER_SECONDS,
    };
  }

  /** Client-facing hardware + SMART telemetry, redacted for the caller's role. */
  async viewFor(role: UserRole, now = new Date()): Promise<HardwareTelemetryView> {
    const [hardware, smart] = await Promise.all([this.hardware(now), this.smart(now)]);
    return {
      checkedAt: now.toISOString(),
      hardware,
      smart: smartStatusForRole(smart, role),
    };
  }
}

export const telemetryFileReaderProvider = { provide: TELEMETRY_FILE_READER, useValue: nodeTelemetryFileReader };
