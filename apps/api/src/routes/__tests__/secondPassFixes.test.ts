import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';
import express from 'express';

const mockSendMail = vi.fn();
const mockDeleteUser = vi.fn();
const mockRunWithAdvisoryLock = vi.fn(async (_key: number, fn: () => Promise<void>) => {
  await fn();
  return true;
});

const mockSelectLimit = vi.fn();
const mockSelectWhere = vi.fn(() => ({ limit: mockSelectLimit }));
const mockSelectFrom = vi.fn(() => ({ where: mockSelectWhere }));
const mockInsertReturning = vi.fn();
const mockInsertValues = vi.fn(() => ({ returning: mockInsertReturning }));
const mockDeleteReturning = vi.fn();
const mockDeleteWhere = vi.fn(() => ({ returning: mockDeleteReturning }));
let mockSupabaseAdmin: { auth: { admin: { deleteUser: (...args: any[]) => any } } } | null = {
  auth: {
    admin: {
      deleteUser: (...args: any[]) => mockDeleteUser(...args),
    },
  },
};

vi.mock('nodemailer', () => ({
  default: {
    createTransport: vi.fn(() => ({
      sendMail: (...args: any[]) => mockSendMail(...args),
    })),
  },
}));

vi.mock('../../middleware/auth.js', () => ({
  requireRole: () => (_req: any, _res: any, next: any) => next(),
  get supabaseAdmin() {
    return mockSupabaseAdmin;
  },
}));

vi.mock('../../lib/db.js', () => ({
  db: {
    select: (..._args: any[]) => ({ from: mockSelectFrom }),
    insert: (..._args: any[]) => ({ values: mockInsertValues }),
    delete: (..._args: any[]) => ({ where: mockDeleteWhere }),
    execute: vi.fn().mockResolvedValue([{ locked: true }]),
  },
  schema: {
    organizations: { id: 'org.id', slug: 'org.slug' },
    users: { id: 'u.id', orgId: 'u.orgId', role: 'u.role', email: 'u.email' },
    invites: {
      id: 'i.id',
      orgId: 'i.orgId',
      email: 'i.email',
      role: 'i.role',
      token: 'i.token',
      status: 'i.status',
      expiresAt: 'i.expiresAt',
      createdAt: 'i.createdAt',
    },
  },
}));

vi.mock('../../workers/ingestionWorker.js', () => ({
  processIngestionJobs: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('../../workers/alertWorker.js', () => ({
  checkAndDeliverAlerts: vi.fn().mockResolvedValue(undefined),
  runRoiAggregation: vi.fn().mockResolvedValue(undefined),
  checkIntegrationsHealth: vi.fn().mockResolvedValue(undefined),
  triggerModelRetrain: vi.fn().mockResolvedValue(undefined),
  sendWeeklyEmailDigest: vi.fn().mockResolvedValue(undefined),
  runWithAdvisoryLock: (...args: [number, () => Promise<void>]) => mockRunWithAdvisoryLock(...args),
}));

import usersRouter from '../users.js';
import cronRouter from '../cron.js';

const ORG_ID = '11111111-1111-4111-8111-111111111111';
const OWNER_ID = '22222222-2222-4222-8222-222222222222';
const MEMBER_ID = '33333333-3333-4333-8333-333333333333';
const INVITE_ID = '66666666-6666-4666-8666-666666666666';

function buildApp() {
  const app = express();
  app.use(express.json());
  app.use((req: any, _res, next) => {
    req.user = { id: OWNER_ID, org_id: ORG_ID, role: 'owner', email: 'owner@example.com' };
    next();
  });
  app.use('/api/users', usersRouter);
  app.use('/cron', cronRouter);
  return app;
}

describe('Second-pass audit regression tests', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.NODE_ENV = 'test';
    mockSupabaseAdmin = {
      auth: {
        admin: {
          deleteUser: (...args: any[]) => mockDeleteUser(...args),
        },
      },
    };
  });

  it('POST /api/users/invites returns email_sent: false when SMTP send fails', async () => {
    mockSelectWhere
      .mockReturnValueOnce({ limit: mockSelectLimit })
      .mockReturnValueOnce({ limit: mockSelectLimit });
    mockSelectLimit.mockResolvedValueOnce([]).mockResolvedValueOnce([]);
    mockInsertReturning.mockResolvedValueOnce([
      {
        id: '44444444-4444-4444-8444-444444444444',
        orgId: ORG_ID,
        email: 'new@example.com',
        role: 'member',
        status: 'pending',
        expiresAt: new Date(),
        createdAt: new Date(),
      },
    ]);
    mockSendMail.mockRejectedValueOnce(new Error('SMTP timeout'));

    const res = await request(buildApp())
      .post('/api/users/invites')
      .send({ email: 'new@example.com', role: 'member' });

    expect(res.status).toBe(201);
    expect(res.body.email_sent).toBe(false);
  });

  it('POST /api/users/invites returns email_sent: true when SMTP send succeeds', async () => {
    mockSelectWhere
      .mockReturnValueOnce({ limit: mockSelectLimit })
      .mockReturnValueOnce({ limit: mockSelectLimit });
    mockSelectLimit.mockResolvedValueOnce([]).mockResolvedValueOnce([]);
    mockInsertReturning.mockResolvedValueOnce([
      {
        id: '55555555-5555-4555-8555-555555555555',
        orgId: ORG_ID,
        email: 'ok@example.com',
        role: 'member',
        status: 'pending',
        expiresAt: new Date(),
        createdAt: new Date(),
      },
    ]);
    mockSendMail.mockResolvedValueOnce({ messageId: 'msg-1' });

    const res = await request(buildApp())
      .post('/api/users/invites')
      .send({ email: 'ok@example.com', role: 'member' });

    expect(res.status).toBe(201);
    expect(res.body.email_sent).toBe(true);
  });

  it('DELETE /api/users/invites/:id revokes a pending invite scoped to org', async () => {
    mockDeleteReturning.mockResolvedValueOnce([{ id: INVITE_ID }]);

    const res = await request(buildApp()).delete(`/api/users/invites/${INVITE_ID}`);

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(mockDeleteWhere).toHaveBeenCalledTimes(1);
  });

  it('DELETE /api/users/invites/:id returns 404 when invite is missing or belongs to another org', async () => {
    mockDeleteReturning.mockResolvedValueOnce([]);

    const res = await request(buildApp()).delete(`/api/users/invites/${INVITE_ID}`);

    expect(res.status).toBe(404);
    expect(res.body.code).toBe('NOT_FOUND');
  });

  it('DELETE /api/users/invites/:id returns 400 on invalid UUID', async () => {
    const res = await request(buildApp()).delete('/api/users/invites/not-a-uuid');

    expect(res.status).toBe(400);
    expect(res.body.code).toBe('INVALID_ID');
    expect(mockDeleteWhere).not.toHaveBeenCalled();
  });

  it('DELETE /api/users/members/:id deletes auth.users row after DB delete', async () => {
    mockSelectWhere.mockReturnValueOnce({ limit: mockSelectLimit });
    mockSelectLimit.mockResolvedValueOnce([{ id: MEMBER_ID, role: 'member' }]);
    mockDeleteUser.mockResolvedValueOnce({ error: null });

    const res = await request(buildApp()).delete(`/api/users/members/${MEMBER_ID}`);

    expect(res.status).toBe(200);
    expect(res.body.auth_deleted).toBe(true);
    expect(mockDeleteWhere).toHaveBeenCalledTimes(1);
    expect(mockDeleteUser).toHaveBeenCalledWith(MEMBER_ID);
  });

  it('DELETE /api/users/workspace deletes auth.users rows for all workspace members', async () => {
    mockSelectWhere
      .mockReturnValueOnce({ limit: mockSelectLimit })
      .mockResolvedValueOnce([{ id: OWNER_ID }, { id: MEMBER_ID }] as any);
    mockSelectLimit.mockResolvedValueOnce([{ id: ORG_ID, slug: 'custom-org' }]);
    mockDeleteUser.mockResolvedValue({ error: null });

    const res = await request(buildApp()).delete('/api/users/workspace');

    expect(res.status).toBe(200);
    expect(res.body.auth_deleted).toBe(true);
    expect(mockDeleteWhere).toHaveBeenCalledTimes(1);
    expect(mockDeleteUser).toHaveBeenCalledWith(OWNER_ID);
    expect(mockDeleteUser).toHaveBeenCalledWith(MEMBER_ID);
  });

  it('DELETE /api/users/workspace returns auth_deleted: false when deleteUser throws', async () => {
    mockSelectWhere
      .mockReturnValueOnce({ limit: mockSelectLimit })
      .mockResolvedValueOnce([{ id: OWNER_ID }] as any);
    mockSelectLimit.mockResolvedValueOnce([{ id: ORG_ID, slug: 'custom-org' }]);
    mockDeleteUser.mockRejectedValueOnce(new Error('Supabase outage'));

    const res = await request(buildApp()).delete('/api/users/workspace');

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.auth_deleted).toBe(false);
  });

  it('DELETE /api/users/workspace logs and returns auth_deleted: false when supabaseAdmin is null', async () => {
    mockSupabaseAdmin = null;
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    mockSelectWhere
      .mockReturnValueOnce({ limit: mockSelectLimit })
      .mockResolvedValueOnce([{ id: OWNER_ID }] as any);
    mockSelectLimit.mockResolvedValueOnce([{ id: ORG_ID, slug: 'custom-org' }]);

    const res = await request(buildApp()).delete('/api/users/workspace');

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.auth_deleted).toBe(false);
    expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('SUPABASE_SERVICE_ROLE_KEY'));
    errorSpy.mockRestore();
  });

  it('DELETE /api/users/workspace still refuses acme-sample-workspace', async () => {
    mockSelectWhere.mockReturnValueOnce({ limit: mockSelectLimit });
    mockSelectLimit.mockResolvedValueOnce([{ id: ORG_ID, slug: 'acme-sample-workspace' }]);

    const res = await request(buildApp()).delete('/api/users/workspace');

    expect(res.status).toBe(403);
    expect(mockDeleteWhere).not.toHaveBeenCalled();
    expect(mockDeleteUser).not.toHaveBeenCalled();
  });

  it('GET /cron/* routes execute under Postgres advisory locks', async () => {
    const app = buildApp();
    const cases: Array<[string, number]> = [
      ['/cron/ingest', 740006],
      ['/cron/alerts', 740001],
      ['/cron/roi', 740002],
      ['/cron/health-check', 740003],
      ['/cron/retrain', 740004],
      ['/cron/digest', 740005],
    ];

    for (const [path, lockKey] of cases) {
      const res = await request(app).get(path);
      expect(res.status).toBe(200);
      expect(mockRunWithAdvisoryLock).toHaveBeenCalledWith(lockKey, expect.any(Function));
    }
  });

  it('GET /cron/* routes return 409 with job name when lock is not acquired', async () => {
    mockRunWithAdvisoryLock.mockResolvedValue(false);
    const app = buildApp();
    const cases: Array<[string, string]> = [
      ['/cron/ingest', 'ingest'],
      ['/cron/alerts', 'alerts'],
      ['/cron/roi', 'roi'],
      ['/cron/health-check', 'health-check'],
      ['/cron/retrain', 'retrain'],
      ['/cron/digest', 'digest'],
    ];

    for (const [path, job] of cases) {
      const res = await request(app).get(path);
      expect(res.status).toBe(409);
      expect(res.body.status).toBe('skipped');
      expect(res.body.job).toBe(job);
    }
  });
});
