import { SupabaseClient } from '@supabase/supabase-js';

export const DEFAULT_GUEST_DEMO_EMAIL = 'guest.recruiter@retentiq.io';

export function getGuestDemoEmail(): string {
  return process.env.GUEST_DEMO_EMAIL?.trim() || DEFAULT_GUEST_DEMO_EMAIL;
}

const LIST_USERS_PAGE_SIZE = 200;
const LIST_USERS_MAX_PAGES = 20;

function isAlreadyRegisteredError(message?: string, status?: number): boolean {
  const lower = (message || '').toLowerCase();
  return (
    status === 422 ||
    lower.includes('already') ||
    lower.includes('exists') ||
    lower.includes('registered')
  );
}

/**
 * Resolves the guest demo Supabase Auth user ID without relying on a page-1-only listUsers call.
 * 1) Checks public.users by email.
 * 2) Attempts auth.admin.createUser (pre-confirmed).
 * 3) On already-registered error, pages through auth.admin.listUsers (up to 20 x 200 users).
 * 4) Syncs the password and email confirmation state from server env on every init.
 */
export async function resolveAndSyncGuestUser(
  adminSupabase: SupabaseClient,
  guestEmail: string,
  guestPassword: string,
): Promise<string> {
  const normalizedEmail = guestEmail.trim().toLowerCase();
  let guestUserId: string | null = null;

  // 1. Fast path: resolve directly from public.users
  const { data: profile, error: profileError } = await adminSupabase
    .from('users')
    .select('id')
    .eq('email', guestEmail)
    .maybeSingle();

  if (profileError) {
    console.warn('[GuestAuth] public.users lookup failed, falling back to Auth:', profileError);
  } else if (profile?.id) {
    guestUserId = profile.id;
  }

  // 2. If not in public.users, attempt to create the auth user directly
  if (!guestUserId) {
    const { data: created, error: createError } = await adminSupabase.auth.admin.createUser({
      email: guestEmail,
      password: guestPassword,
      email_confirm: true,
      user_metadata: {
        full_name: 'Recruiter Guest',
      },
    });

    if (!createError && created?.user?.id) {
      return created.user.id;
    }

    if (
      !createError ||
      !isAlreadyRegisteredError(createError.message, (createError as { status?: number }).status)
    ) {
      throw new Error(
        `Failed to create guest user (${guestEmail}): ${createError?.message || 'Unknown error'}`,
      );
    }

    // 3. User already exists in Auth but was missing from public.users — page through listUsers
    for (let page = 1; page <= LIST_USERS_MAX_PAGES; page++) {
      const { data: listData, error: listError } = await adminSupabase.auth.admin.listUsers({
        page,
        perPage: LIST_USERS_PAGE_SIZE,
      });

      if (listError) {
        throw new Error(`Database auth error while locating guest user: ${listError.message}`);
      }

      const users = listData?.users ?? [];
      const match = users.find((u) => u.email?.toLowerCase() === normalizedEmail);
      if (match?.id) {
        guestUserId = match.id;
        break;
      }

      if (users.length < LIST_USERS_PAGE_SIZE) {
        break;
      }
    }

    if (!guestUserId) {
      throw new Error(
        `Guest user "${guestEmail}" appears to exist in Auth but was not found within ${LIST_USERS_MAX_PAGES} pages (${LIST_USERS_MAX_PAGES * LIST_USERS_PAGE_SIZE} users).`,
      );
    }
  }

  // 4. Sync password and email_confirm so server env is always the single source of truth
  const { error: updateError } = await adminSupabase.auth.admin.updateUserById(guestUserId, {
    password: guestPassword,
    email_confirm: true,
  });

  if (updateError) {
    throw new Error(`Failed to synchronize guest user credentials: ${updateError.message}`);
  }

  return guestUserId;
}
