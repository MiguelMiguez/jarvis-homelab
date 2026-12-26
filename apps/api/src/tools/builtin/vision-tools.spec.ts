import { vi } from 'vitest';
import type { AuthenticatedUser } from '../../auth/auth.constants.js';
import { assertValidTool } from '../tool-registry.js';
import { VisionAnalyzeSnapshotTool } from './vision-tools.js';

const ADMIN: AuthenticatedUser = {
  id: '01950000-0000-7000-8000-000000000001',
  username: 'miguel',
  displayName: 'Miguel',
  role: 'admin',
};

describe('VisionAnalyzeSnapshotTool', () => {
  it('registers as personal L0 admin-only tool and pauses during Gaming Mode', async () => {
    const vision = {
      analyzeSnapshot: vi.fn(async () => ({
        model: 'qwen2.5vl:7b',
        description: 'Escritorio despejado.',
        capturedAt: '2026-12-26T16:00:00.000Z',
        imageBytes: 1234,
      })),
    };
    const gaming = { isActive: vi.fn(async () => true) };
    const tool = new VisionAnalyzeSnapshotTool(vision as never, gaming as never);

    expect(() => assertValidTool(tool)).not.toThrow();
    expect(tool.personal).toBe(true);
    expect(tool.riskLevel).toBe('L0');

    await expect(
      tool.execute({ prompt: '¿Qué ves?' }, { user: ADMIN, invocationId: 'inv-1', signal: new AbortController().signal }),
    ).rejects.toThrow('Gaming Mode');
    expect(vision.analyzeSnapshot).not.toHaveBeenCalled();

    gaming.isActive.mockResolvedValueOnce(false);
    const result = await tool.execute(
      { prompt: '¿Qué ves?' },
      { user: ADMIN, invocationId: 'inv-2', signal: new AbortController().signal },
    );
    expect(vision.analyzeSnapshot).toHaveBeenCalledWith('¿Qué ves?', expect.any(AbortSignal));
    expect(result).toMatchObject({ description: 'Escritorio despejado.' });
  });
});
