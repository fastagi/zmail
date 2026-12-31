const messages = {
  user: {
    title: 'Personal usage',
    description: 'The finite metric catalog for the current account.',
  },
  organization: {
    title: 'Team usage',
    description: 'What this team has used. Only owners and admins see this.',
  },
  columns: {
    metric: 'Metric',
    used: 'Used',
    limit: 'Limit',
    remaining: 'Remaining',
    period: 'UTC period',
  },
  metrics: {
    apiRequests: 'API requests',
    aiInputTokens: 'AI input tokens',
    aiOutputTokens: 'AI output tokens',
    assetTransferBytes: 'Asset transfer bytes',
    workflowRuns: 'Workflow runs',
  },
  units: {
    request: 'requests',
    token: 'tokens',
    byte: 'bytes',
    run: 'runs',
  },
  unlimited: 'Unlimited',
  notApplicable: 'N/A',
  overage: '{count} over',
  retry: 'Retry',
  errors: {
    forbidden: 'You do not have permission to view this usage.',
    generic: 'Usage could not be loaded.',
    invalidResponse: 'The usage service returned invalid data.',
    unavailable: 'The usage service is temporarily unavailable.',
  },
} as const;

export default messages;
export type UsageMessages = typeof messages;
