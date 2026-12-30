export const PROTECTED_BOTID_ROUTES = [
  { path: '/api/auth/guest', method: 'POST' },
  { path: '/api/chat', method: 'POST' },
  { path: '/api/contact', method: 'POST' },
  { path: '/onboarding', method: 'POST' },
] as const;
