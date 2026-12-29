export function getAiServiceUrl(): string {
  return (process.env.AI_SERVICE_URL || 'http://localhost:8000').replace(/\/+$/, '');
}

export function getAiServiceHeaders(includeContentType = true): Record<string, string> {
  const headers: Record<string, string> = {};
  if (includeContentType) {
    headers['Content-Type'] = 'application/json';
  }
  const internalKey = process.env.AI_INTERNAL_KEY;
  if (internalKey) {
    headers['X-Internal-API-Key'] = internalKey;
  }
  return headers;
}
