import { backupsService } from '@/features/backups/services/backups-service';
import { ClientErrorCode } from '@/http/codes';

const sampleRun = {
  id: 14,
  backup_id: '20261202T030000Z-a1b2c3d4',
  status: 'succeeded',
  trigger: 'scheduled',
  storage_key: 'zmail/backups/20261202T030000Z-a1b2c3d4.tar.zst.enc',
  encryption: 'aes-256-gcm',
  size_bytes: 52_428_800,
  database_bytes: 31_457_280,
  attachments_bytes: 20_971_520,
  attachment_count: 18,
  ciphertext_sha256: 'deadbeef0123456789abcdef',
  pruned_count: 2,
  duration_ms: 4_350,
  error_summary: '',
  started_at: '2026-12-02T03:00:00Z',
  completed_at: '2026-12-02T03:00:04Z',
};

const sampleStatus = {
  enabled: true,
  status: 'healthy',
  schedule_interval: '24h',
  retention: { daily: 7, weekly: 4 },
  storage: {
    endpoint_host: 's3.us-east-1.amazonaws.com',
    bucket: 'zmail-offsite-backups',
    region: 'us-east-1',
    prefix: 'zmail/backups',
  },
  encryption: 'aes-256-gcm',
  latest_successful_at: '2026-12-02T03:00:04Z',
  latest_run: sampleRun,
  recent_runs: [sampleRun],
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    headers: { 'content-type': 'application/json' },
    status,
  });
}

describe('backupsService.status', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('requests /api/v1/operator/backups and parses a valid status payload', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(json({ code: 0, message: 'success', data: sampleStatus }));
    vi.stubGlobal('fetch', fetchMock);

    const controller = new AbortController();
    const result = await backupsService.status(controller.signal);

    expect(fetchMock).toHaveBeenCalledWith(
      '/api/v1/operator/backups',
      expect.objectContaining({ method: 'GET' }),
    );
    expect(result).toEqual(sampleStatus);
  });

  it('rejects a malformed payload with CLIENT.INVALID_RESPONSE', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      json({
        code: 0,
        message: 'success',
        data: {
          ...sampleStatus,
          status: 'unknown_state',
        },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    await expect(backupsService.status()).rejects.toMatchObject({
      errorCode: ClientErrorCode.INVALID_RESPONSE,
    });
  });

  it('rejects a payload with negative byte counts', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      json({
        code: 0,
        message: 'success',
        data: {
          ...sampleStatus,
          recent_runs: [{ ...sampleRun, size_bytes: -1 }],
        },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    await expect(backupsService.status()).rejects.toMatchObject({
      errorCode: ClientErrorCode.INVALID_RESPONSE,
    });
  });
});
