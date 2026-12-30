import { Router, Request, Response, NextFunction } from 'express';
import { db, schema } from '../lib/db.js';
import { eq, and, gt, sql } from 'drizzle-orm';
import { z } from 'zod';
import { validateBody } from '../middleware/validate.js';
import { requireRole, supabaseAdmin } from '../middleware/auth.js';
import { getPrimaryAppUrl, hashInviteToken, isValidUuid } from '../lib/security.js';
import nodemailer from 'nodemailer';
import { v4 as uuidv4 } from 'uuid';

const router = Router();

const ROLE_RANK: Record<string, number> = {
  owner: 4,
  admin: 3,
  member: 2,
  viewer: 1,
};

const updateProfileSchema = z.object({
  name: z.string().max(100).optional(),
  avatar_url: z
    .string()
    .max(1_200_000)
    .refine(
      (val) =>
        val === '' ||
        val.startsWith('https://') ||
        /^data:image\/(png|jpeg|webp);base64,/i.test(val),
      'Avatar URL must be an HTTPS URL or PNG/JPEG/WebP data URI',
    )
    .optional(),
});

/**
 * GET /api/users/profile
 * Retrieve authenticated user profile details from Postgres users table.
 */
router.get('/profile', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = req.user!.id;
    const orgId = req.user!.org_id;

    const userRow = await db
      .select({
        id: schema.users.id,
        orgId: schema.users.orgId,
        email: schema.users.email,
        role: schema.users.role,
        name: schema.users.name,
        avatarUrl: schema.users.avatarUrl,
      })
      .from(schema.users)
      .where(eq(schema.users.id, userId))
      .limit(1)
      .then((rows) => rows[0]);

    if (!userRow) {
      res.status(404).json({
        error: 'User profile not found. Complete onboarding first.',
        code: 'PROFILE_NOT_FOUND',
      });
      return;
    }

    // Fetch organization name
    const orgRow = await db
      .select({ name: schema.organizations.name })
      .from(schema.organizations)
      .where(eq(schema.organizations.id, orgId))
      .limit(1)
      .then((rows) => rows[0]);

    res.json({
      id: userRow.id,
      org_id: userRow.orgId,
      email: userRow.email,
      role: userRow.role,
      name: userRow.name || '',
      avatar_url: userRow.avatarUrl || '',
      org_name: orgRow?.name || 'Workspace',
    });
  } catch (err) {
    next(err);
  }
});

/**
 * PUT /api/users/profile
 * Update user display name and avatar URL (supports base64 image data strings).
 */
router.put(
  '/profile',
  validateBody(updateProfileSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const userId = req.user!.id;
      const { name, avatar_url } = req.body;

      const userRow = await db
        .select({
          id: schema.users.id,
          name: schema.users.name,
          avatarUrl: schema.users.avatarUrl,
        })
        .from(schema.users)
        .where(eq(schema.users.id, userId))
        .limit(1)
        .then((rows) => rows[0]);

      if (!userRow) {
        res.status(404).json({
          error: 'User profile not found. Complete onboarding first.',
          code: 'PROFILE_NOT_FOUND',
        });
        return;
      }

      const [updatedUser] = await db
        .update(schema.users)
        .set({
          name: name !== undefined ? name : userRow.name,
          avatarUrl: avatar_url !== undefined ? avatar_url : userRow.avatarUrl,
        })
        .where(eq(schema.users.id, userId))
        .returning({
          id: schema.users.id,
          orgId: schema.users.orgId,
          email: schema.users.email,
          role: schema.users.role,
          name: schema.users.name,
          avatarUrl: schema.users.avatarUrl,
        });

      res.json({
        id: updatedUser.id,
        org_id: updatedUser.orgId,
        email: updatedUser.email,
        role: updatedUser.role,
        name: updatedUser.name || '',
        avatar_url: updatedUser.avatarUrl || '',
      });
    } catch (err) {
      next(err);
    }
  },
);

const host = process.env.SMTP_HOST || 'smtp.mailtrap.io';
const port = parseInt(process.env.SMTP_PORT || '2525', 10);
const user = process.env.SMTP_USER;
const pass = process.env.SMTP_PASS;

const transportOptions: any = {
  host,
  port,
  secure: port === 465,
  ...(port === 587 ? { requireTLS: true } : {}),
  connectionTimeout: 10000,
  greetingTimeout: 10000,
};

if (user && pass && user !== 'your-smtp-username' && pass !== 'your-smtp-password') {
  transportOptions.auth = { user, pass };
}

const transporter = nodemailer.createTransport(transportOptions);

/**
 * GET /api/users/invites
 * List all invites for the organization (owner/admin only).
 */
router.get(
  '/invites',
  requireRole('owner', 'admin'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const orgId = req.user!.org_id;
      const list = await db
        .select({
          id: schema.invites.id,
          orgId: schema.invites.orgId,
          email: schema.invites.email,
          role: schema.invites.role,
          status: schema.invites.status,
          expiresAt: schema.invites.expiresAt,
          createdAt: schema.invites.createdAt,
        })
        .from(schema.invites)
        .where(eq(schema.invites.orgId, orgId));
      res.json(list);
    } catch (err) {
      next(err);
    }
  },
);

/**
 * POST /api/users/invites
 * Invite a new member to the organization (owner/admin only).
 */
router.post(
  '/invites',
  requireRole('owner', 'admin'),
  validateBody(
    z.object({
      email: z.string().email(),
      role: z.enum(['admin', 'member', 'viewer']).default('member'),
    }),
  ),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const orgId = req.user!.org_id;
      const email = req.body.email.trim().toLowerCase();
      const role = req.body.role;

      // Only check membership within the caller's own org to avoid cross-tenant email enumeration
      const existingMember = await db
        .select({ id: schema.users.id })
        .from(schema.users)
        .where(and(eq(schema.users.orgId, orgId), sql`lower(${schema.users.email}) = ${email}`))
        .limit(1);

      if (existingMember.length > 0) {
        res.status(400).json({
          error: 'User is already a member of this workspace',
          code: 'USER_ALREADY_MEMBER',
        });
        return;
      }

      // Check if active invite already exists
      const existingInvite = await db
        .select({ id: schema.invites.id })
        .from(schema.invites)
        .where(
          and(
            eq(schema.invites.orgId, orgId),
            sql`lower(${schema.invites.email}) = ${email}`,
            eq(schema.invites.status, 'pending'),
          ),
        )
        .limit(1);

      if (existingInvite.length > 0) {
        res.status(400).json({
          error: 'An invite is already pending for this email address',
          code: 'INVITE_PENDING',
        });
        return;
      }

      const token = uuidv4();
      const tokenHash = hashInviteToken(token);
      const expiresAt = new Date();
      expiresAt.setDate(expiresAt.getDate() + 7); // 7 days expiration

      const [newInvite] = await db
        .insert(schema.invites)
        .values({
          orgId,
          email,
          role,
          token: tokenHash,
          status: 'pending',
          expiresAt,
        })
        .returning({
          id: schema.invites.id,
          orgId: schema.invites.orgId,
          email: schema.invites.email,
          role: schema.invites.role,
          status: schema.invites.status,
          expiresAt: schema.invites.expiresAt,
          createdAt: schema.invites.createdAt,
        });

      // Send email invitation with plaintext token (only hash is stored in DB)
      const appUrl = getPrimaryAppUrl();
      const inviteLink = `${appUrl}/signup?token=${encodeURIComponent(token)}`;

      let emailSent = true;
      try {
        await transporter.sendMail({
          from: process.env.SMTP_FROM || 'noreply@retentiq.io',
          to: email,
          subject: `[RetentIQ] Invite to join organization`,
          html: `
          <div style="font-family: sans-serif; padding: 20px; color: #1e293b;">
            <h2>You've been invited to join RetentIQ!</h2>
            <p>You have been invited as a <strong>${role}</strong>.</p>
            <p>Click the button below to sign up and join your workspace:</p>
            <p style="margin: 24px 0;">
              <a href="${inviteLink}" style="background-color: #4f46e5; color: white; padding: 12px 24px; text-decoration: none; border-radius: 8px; font-weight: bold;">Join Workspace</a>
            </p>
            <p style="font-size: 11px; color: #64748b;">This invite link expires in 7 days.</p>
          </div>
        `,
        });
      } catch (mailErr: any) {
        emailSent = false;
        console.error('[Invites] Failed to send email invite:', mailErr.message);
      }

      res.status(201).json({ ...newInvite, email_sent: emailSent });
    } catch (err) {
      next(err);
    }
  },
);

/**
 * DELETE /api/users/invites/:id
 * Revoke a pending organization invite (owner/admin only).
 */
router.delete(
  '/invites/:id',
  requireRole('owner', 'admin'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const id = req.params.id as string;
      if (!isValidUuid(id)) {
        res.status(400).json({ error: 'Invalid invite ID format', code: 'INVALID_ID' });
        return;
      }

      const orgId = req.user!.org_id;
      const deleted = await db
        .delete(schema.invites)
        .where(
          and(
            eq(schema.invites.id, id),
            eq(schema.invites.orgId, orgId),
            eq(schema.invites.status, 'pending'),
          ),
        )
        .returning({ id: schema.invites.id });

      if (deleted.length === 0) {
        res.status(404).json({ error: 'Invite not found', code: 'NOT_FOUND' });
        return;
      }

      res.json({ success: true, message: 'Invite revoked successfully' });
    } catch (err) {
      next(err);
    }
  },
);

/**
 * POST /api/users/invites/accept/:token
 * Atomically accept an invitation inside a transaction. Refuses to overwrite an
 * existing user who already belongs to a different organization.
 */
router.post('/invites/accept/:token', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const token = req.params.token as string;
    const userId = req.user!.id;
    const email = req.user!.email?.trim().toLowerCase();

    if (!isValidUuid(token)) {
      res.status(400).json({ error: 'Invalid invite token format', code: 'INVALID_TOKEN' });
      return;
    }

    if (!email) {
      res.status(400).json({ error: 'Auth email is missing', code: 'AUTH_EMAIL_MISSING' });
      return;
    }

    const tokenHash = hashInviteToken(token);

    const outcome = await db.transaction(async (tx) => {
      // Check invite exists and matches email before claiming
      const invite = await tx
        .select()
        .from(schema.invites)
        .where(and(eq(schema.invites.token, tokenHash), eq(schema.invites.status, 'pending')))
        .limit(1)
        .then((rows) => rows[0]);

      if (!invite) {
        return { kind: 'not_found' as const };
      }

      if (invite.expiresAt && new Date(invite.expiresAt) < new Date()) {
        await tx
          .update(schema.invites)
          .set({ status: 'expired' })
          .where(eq(schema.invites.id, invite.id));
        return { kind: 'expired' as const };
      }

      if (invite.email.toLowerCase() !== email) {
        return { kind: 'wrong_email' as const };
      }

      // Guard against silently moving an existing user out of another organization
      const existingUser = await tx
        .select({
          id: schema.users.id,
          orgId: schema.users.orgId,
          role: schema.users.role,
          email: schema.users.email,
          name: schema.users.name,
          avatarUrl: schema.users.avatarUrl,
        })
        .from(schema.users)
        .where(eq(schema.users.id, userId))
        .limit(1)
        .then((rows) => rows[0]);

      if (existingUser && existingUser.orgId && existingUser.orgId !== invite.orgId) {
        return { kind: 'org_conflict' as const };
      }

      // Atomically claim the pending, unexpired invite
      const [claimed] = await tx
        .update(schema.invites)
        .set({ status: 'accepted' })
        .where(
          and(
            eq(schema.invites.id, invite.id),
            eq(schema.invites.status, 'pending'),
            gt(schema.invites.expiresAt, new Date()),
          ),
        )
        .returning();

      if (!claimed) {
        return { kind: 'not_found' as const };
      }

      let safeUser;
      if (existingUser) {
        const [updated] = await tx
          .update(schema.users)
          .set({
            onboardingComplete: true,
          })
          .where(eq(schema.users.id, userId))
          .returning({
            id: schema.users.id,
            orgId: schema.users.orgId,
            email: schema.users.email,
            role: schema.users.role,
            name: schema.users.name,
            avatarUrl: schema.users.avatarUrl,
          });
        safeUser = updated;
      } else {
        const [inserted] = await tx
          .insert(schema.users)
          .values({
            id: userId,
            orgId: claimed.orgId,
            email,
            role: claimed.role,
            name: email.split('@')[0],
            onboardingComplete: true,
          })
          .returning({
            id: schema.users.id,
            orgId: schema.users.orgId,
            email: schema.users.email,
            role: schema.users.role,
            name: schema.users.name,
            avatarUrl: schema.users.avatarUrl,
          });
        safeUser = inserted;
      }

      return { kind: 'ok' as const, user: safeUser };
    });

    if (outcome.kind === 'not_found') {
      res
        .status(404)
        .json({ error: 'Invite token not found or already accepted', code: 'INVITE_NOT_FOUND' });
      return;
    }
    if (outcome.kind === 'expired') {
      res.status(410).json({ error: 'Invite token has expired', code: 'INVITE_EXPIRED' });
      return;
    }
    if (outcome.kind === 'wrong_email') {
      res
        .status(403)
        .json({ error: 'This invitation belongs to a different email address', code: 'FORBIDDEN' });
      return;
    }
    if (outcome.kind === 'org_conflict') {
      res.status(409).json({
        error: 'Your account already belongs to another workspace.',
        code: 'ORG_CONFLICT',
      });
      return;
    }

    res.json({ success: true, user: outcome.user });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/users/members
 * List all members in the organization.
 */
router.get('/members', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const orgId = req.user!.org_id;
    const list = await db
      .select({
        id: schema.users.id,
        orgId: schema.users.orgId,
        email: schema.users.email,
        role: schema.users.role,
        name: schema.users.name,
        avatarUrl: schema.users.avatarUrl,
        onboardingComplete: schema.users.onboardingComplete,
        createdAt: schema.users.createdAt,
      })
      .from(schema.users)
      .where(eq(schema.users.orgId, orgId));
    res.json(list);
  } catch (err) {
    next(err);
  }
});

/**
 * DELETE /api/users/members/:id
 * Remove member from organization (owner/admin only, strict role hierarchy, cannot remove self or last owner).
 */
router.delete(
  '/members/:id',
  requireRole('owner', 'admin'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const id = req.params.id as string;
      if (!isValidUuid(id)) {
        res.status(400).json({ error: 'Invalid member ID format', code: 'INVALID_ID' });
        return;
      }

      const orgId = req.user!.org_id;
      const callerId = req.user!.id;
      const callerRole = req.user!.role!;

      if (id === callerId) {
        res.status(400).json({
          error: 'You cannot remove yourself from the workspace',
          code: 'CANNOT_REMOVE_SELF',
        });
        return;
      }

      const target = await db
        .select({ id: schema.users.id, role: schema.users.role })
        .from(schema.users)
        .where(and(eq(schema.users.id, id), eq(schema.users.orgId, orgId)))
        .limit(1)
        .then((rows) => rows[0]);

      if (!target) {
        res.status(404).json({ error: 'Member not found', code: 'NOT_FOUND' });
        return;
      }

      // Enforce strict hierarchy: callers can only remove strictly lower-ranked roles
      // (owners may remove other owners only if at least one owner remains)
      const callerRank = ROLE_RANK[callerRole] || 0;
      const targetRank = ROLE_RANK[target.role] || 0;
      if (callerRole !== 'owner' && targetRank >= callerRank) {
        res.status(403).json({
          error: 'You do not have permission to remove a member with this role',
          code: 'FORBIDDEN',
        });
        return;
      }

      if (target.role === 'owner') {
        const owners = await db
          .select({ id: schema.users.id })
          .from(schema.users)
          .where(and(eq(schema.users.orgId, orgId), eq(schema.users.role, 'owner')));
        if (owners.length <= 1) {
          res.status(400).json({
            error: 'Cannot remove the last owner of the workspace',
            code: 'LAST_OWNER',
          });
          return;
        }
      }

      await db
        .delete(schema.users)
        .where(and(eq(schema.users.id, id), eq(schema.users.orgId, orgId)));

      const authDeleted = await deleteAuthUsers([id], 'member removal');

      res.json({
        success: true,
        auth_deleted: authDeleted,
        message: authDeleted
          ? 'Member removed successfully'
          : 'Member removed, but their auth account could not be deleted.',
      });
    } catch (err) {
      next(err);
    }
  },
);

/**
 * DELETE /api/users/workspace
 * Owner-only permanent deletion of the current workspace and all cascaded data.
 * Refuses to delete the shared guest demo workspace.
 */
router.delete(
  '/workspace',
  requireRole('owner'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const orgId = req.user!.org_id;
      const org = await db
        .select({ id: schema.organizations.id, slug: schema.organizations.slug })
        .from(schema.organizations)
        .where(eq(schema.organizations.id, orgId))
        .limit(1)
        .then((rows) => rows[0]);

      if (!org) {
        res.status(404).json({ error: 'Workspace not found', code: 'NOT_FOUND' });
        return;
      }

      if (org.slug === 'acme-sample-workspace') {
        res.status(403).json({
          error: 'The shared demo workspace cannot be deleted.',
          code: 'FORBIDDEN',
        });
        return;
      }

      const memberRows = await db
        .select({ id: schema.users.id })
        .from(schema.users)
        .where(eq(schema.users.orgId, orgId));
      const memberIds = memberRows.map((m) => m.id);

      await db.delete(schema.organizations).where(eq(schema.organizations.id, orgId));

      const authDeleted = await deleteAuthUsers(memberIds, 'workspace delete');

      res.json({
        success: true,
        auth_deleted: authDeleted,
        message: authDeleted
          ? 'Workspace deleted successfully'
          : 'Workspace deleted, but one or more auth accounts could not be removed.',
      });
    } catch (err) {
      next(err);
    }
  },
);

async function deleteAuthUsers(memberIds: string[], context: string): Promise<boolean> {
  if (memberIds.length === 0) return true;

  if (!supabaseAdmin) {
    console.error(
      `[Users] SUPABASE_SERVICE_ROLE_KEY is missing; skipping auth.users cleanup after ${context} for ${memberIds.length} user(s).`,
    );
    return false;
  }

  let allDeleted = true;
  await Promise.allSettled(
    memberIds.map(async (memberId) => {
      try {
        const { error: authDeleteErr } = await supabaseAdmin!.auth.admin.deleteUser(memberId);
        if (authDeleteErr && authDeleteErr.status !== 404) {
          allDeleted = false;
          console.error(
            `[Users] Failed to delete auth user ${memberId} after ${context}:`,
            authDeleteErr.message,
          );
        }
      } catch (authErr: any) {
        allDeleted = false;
        console.error(
          `[Users] Exception deleting auth user ${memberId} after ${context}:`,
          authErr?.message,
        );
      }
    }),
  );

  return allDeleted;
}

export default router;
