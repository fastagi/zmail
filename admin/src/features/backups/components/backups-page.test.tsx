import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import '@/i18n';
import { BackupsPage } from '@/features/backups/components/backups-page';
import type { OperatorBackupRun, OperatorBackupsStatus } from '@/features/backups/types';
import { formatBytes, formatDuration } from '@/features/backups/utils/format-backups';

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    headers: { 'content-type': 'application/json' },
    status,
  });
}

function failure(status: number, errorCode: string, requestId?: string) {
  return json(
    {
      code: status,
      message: 'failed',
      error_code: errorCode,
      ...(requestId ? { request_id: requestId } : {}),
    },
    status,
  );
}

function withQueryClient(children: ReactNode) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
}

const succeededRun: OperatorBackupRun = {
  id: 21,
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

const failedRun: OperatorBackupRun = {
  id: 22,
  backup_id: '20261202T040000Z-deadbeef',
  status: 'failed',
  trigger: 'manual',
  storage_key: '',
  encryption: 'aes-256-gcm',
  size_bytes: 0,
  database_bytes: 0,
  attachments_bytes: 0,
  attachment_count: 0,
  ciphertext_sha256: '',
  pruned_count: 0,
  duration_ms: 820,
  error_summary: 's3 upload rejected: access denied',
  started_at: '2026-12-02T04:00:00Z',
  completed_at: '2026-12-02T04:00:01Z',
};

const healthyStatus: OperatorBackupsStatus = {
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
  latest_run: succeededRun,
  recent_runs: [succeededRun],
};

describe('BackupsPage', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('renders healthy summary cards, recent runs table, and refreshes on click', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(json({ code: 0, message: 'success', data: healthyStatus }))
      .mockResolvedValueOnce(json({ code: 0, message: 'success', data: healthyStatus }));
    vi.stubGlobal('fetch', fetchMock);

    render(withQueryClient(<BackupsPage />));

    expect(await screen.findByText('s3.us-east-1.amazonaws.com')).toBeInTheDocument();
    expect(screen.getAllByText('Healthy').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('zmail-offsite-backups')).toBeInTheDocument();
    expect(screen.getByText('us-east-1')).toBeInTheDocument();
    expect(screen.getByText('zmail/backups')).toBeInTheDocument();
    expect(screen.getByText('aes-256-gcm')).toBeInTheDocument();
    expect(screen.getByText('7 days')).toBeInTheDocument();
    expect(screen.getByText('4 weeks')).toBeInTheDocument();
    expect(screen.getByText('24h')).toBeInTheDocument();

    const row = screen.getByText('20261202T030000Z-a1b2c3d4').closest('tr') as HTMLElement;
    expect(within(row).getByText('Succeeded')).toBeInTheDocument();
    expect(within(row).getByText('Scheduled')).toBeInTheDocument();
    expect(within(row).getByText('50 MiB')).toBeInTheDocument();
    expect(within(row).getByText('30 MiB')).toBeInTheDocument();
    expect(within(row).getByText('18 (20 MiB)')).toBeInTheDocument();
    expect(within(row).getByText('2')).toBeInTheDocument();
    expect(within(row).getByText('4.4 s')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
    await screen.findByText('zmail-offsite-backups');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/v1/operator/backups',
      expect.objectContaining({ method: 'GET' }),
    );
  });

  it('shows disabled callout and Never when offsite backups are disabled', async () => {
    const disabledStatus: OperatorBackupsStatus = {
      enabled: false,
      status: 'disabled',
      schedule_interval: '',
      retention: { daily: 0, weekly: 0 },
      storage: { endpoint_host: '', bucket: '', region: '', prefix: '' },
      encryption: '',
      latest_successful_at: null,
      latest_run: null,
      recent_runs: [],
    };
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(json({ code: 0, message: 'success', data: disabledStatus })),
    );

    render(withQueryClient(<BackupsPage />));

    const callout = await screen.findByRole('status');
    expect(callout).toHaveTextContent('Offsite backups are disabled');
    expect(screen.getAllByText('Disabled').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('Never')).toBeInTheDocument();
    expect(screen.getByText('No backup runs have been recorded yet.')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('shows failing alert banner and error summary in the runs table', async () => {
    const failingStatus: OperatorBackupsStatus = {
      ...healthyStatus,
      status: 'failing',
      latest_run: failedRun,
      recent_runs: [failedRun, succeededRun],
    };
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(json({ code: 0, message: 'success', data: failingStatus })),
    );

    render(withQueryClient(<BackupsPage />));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Offsite backups are failing');
    expect(alert).toHaveTextContent('s3 upload rejected: access denied');

    const row = screen.getByText('20261202T040000Z-deadbeef').closest('tr') as HTMLElement;
    expect(within(row).getByText('Failed')).toBeInTheDocument();
    expect(within(row).getByText('Manual')).toBeInTheDocument();
    expect(within(row).getByText('820 ms')).toBeInTheDocument();
    expect(within(row).getByText('s3 upload rejected: access denied')).toBeInTheDocument();
  });

  it('shows degraded alert banner when status is degraded', async () => {
    const degradedStatus: OperatorBackupsStatus = {
      ...healthyStatus,
      status: 'degraded',
      latest_run: failedRun,
      recent_runs: [failedRun, succeededRun],
    };
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(json({ code: 0, message: 'success', data: degradedStatus })),
    );

    render(withQueryClient(<BackupsPage />));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Offsite backups are degraded');
    expect(alert).toHaveTextContent('s3 upload rejected: access denied');
  });

  it('shows empty runs state cleanly when enabled but never run', async () => {
    const neverRunStatus: OperatorBackupsStatus = {
      ...healthyStatus,
      status: 'never_run',
      latest_successful_at: null,
      latest_run: null,
      recent_runs: [],
    };
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(json({ code: 0, message: 'success', data: neverRunStatus })),
    );

    render(withQueryClient(<BackupsPage />));

    expect(await screen.findByText('No backup runs have been recorded yet.')).toBeInTheDocument();
    expect(screen.getAllByText('Never run').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('Never')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('shows retryable error state with request ID and recovers on Retry', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(failure(503, 'COMMON.SERVICE_UNAVAILABLE', 'req_bak_503'))
      .mockResolvedValueOnce(json({ code: 0, message: 'success', data: healthyStatus }));
    vi.stubGlobal('fetch', fetchMock);

    render(withQueryClient(<BackupsPage />));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(/could not be loaded/i);
    expect(alert).toHaveTextContent('req_bak_503');

    fireEvent.click(within(alert).getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('zmail-offsite-backups')).toBeInTheDocument();
  });

  it('shows not-permitted state without Retry when capability is missing', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(failure(403, 'OPERATOR.CAPABILITY_REQUIRED')));

    render(withQueryClient(<BackupsPage />));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Not permitted');
    expect(within(alert).queryByRole('button', { name: 'Retry' })).not.toBeInTheDocument();
  });
});

describe('backup formatting helpers', () => {
  it('formats byte sizes in binary units', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(1_536)).toBe('1.5 KiB');
    expect(formatBytes(52_428_800)).toBe('50 MiB');
    expect(formatBytes(1_342_177_280)).toBe('1.25 GiB');
  });

  it('formats run durations cleanly', () => {
    expect(formatDuration(0)).toBe('0 ms');
    expect(formatDuration(450)).toBe('450 ms');
    expect(formatDuration(4_350)).toBe('4.4 s');
    expect(formatDuration(72_000)).toBe('1m 12s');
  });
});
