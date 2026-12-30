import { NextResponse, type NextRequest } from 'next/server';
import { createServerClient } from '@supabase/ssr';

export async function proxy(request: NextRequest) {
  let response = NextResponse.next({
    request,
  });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet, headers) {
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
          response = NextResponse.next({
            request,
          });
          cookiesToSet.forEach(({ name, value, options }) =>
            response.cookies.set(name, value, options),
          );
          if (headers) {
            Object.entries(headers).forEach(([key, value]) => {
              response.headers.set(key, value as string);
            });
          }
        },
      },
    },
  );

  const isSessionMissing = (err: unknown) =>
    (err as { name?: string })?.name === 'AuthSessionMissingError';

  const hasAuthCookie = request.cookies
    .getAll()
    .some((c) => c.name.startsWith('sb-') && c.name.includes('-auth-token'));

  let user = null;
  if (hasAuthCookie) {
    try {
      const {
        data: { user: authUser },
        error: authError,
      } = await supabase.auth.getUser();
      if (authError) {
        const msg = String(authError.message || '').toLowerCase();
        const code = String((authError as { code?: string }).code || '').toLowerCase();
        const isStaleToken =
          code === 'refresh_token_not_found' ||
          msg.includes('refresh token') ||
          msg.includes('invalid refresh token');
        if (isStaleToken) {
          request.cookies
            .getAll()
            .filter((c) => c.name.startsWith('sb-'))
            .forEach((c) => {
              request.cookies.delete(c.name);
              response.cookies.delete(c.name);
            });
        } else if (!isSessionMissing(authError)) {
          console.error('Supabase auth check in proxy middleware failed:', authError);
        }
      } else {
        user = authUser;
      }
    } catch (error) {
      if (!isSessionMissing(error)) {
        console.error('Supabase auth check in proxy middleware failed:', error);
      }
    }
  }

  const isDashboardRoute = request.nextUrl.pathname.startsWith('/dashboard');
  const isOnboardingRoute = request.nextUrl.pathname.startsWith('/onboarding');
  const isAuthRoute =
    request.nextUrl.pathname === '/login' || request.nextUrl.pathname === '/signup';

  const redirectWithCookies = (path: string) => {
    const redirectResponse = NextResponse.redirect(new URL(path, request.url));
    response.cookies.getAll().forEach((cookie) => {
      redirectResponse.cookies.set(cookie);
    });
    return redirectResponse;
  };

  if (isDashboardRoute) {
    if (!user) {
      return redirectWithCookies('/login');
    }

    try {
      const { data: profile, error: profileError } = await supabase
        .from('users')
        .select('onboarding_complete')
        .eq('id', user.id)
        .maybeSingle();

      if (!profileError && (!profile || !profile.onboarding_complete)) {
        return redirectWithCookies('/onboarding?step=1');
      }
    } catch (error) {
      if (!isSessionMissing(error)) {
        console.error('Profile lookup failed in proxy middleware:', error);
      }
    }
  }

  if (isOnboardingRoute) {
    if (!user) {
      return redirectWithCookies('/login');
    }

    try {
      const { data: profile, error: profileError } = await supabase
        .from('users')
        .select('onboarding_complete')
        .eq('id', user.id)
        .maybeSingle();

      if (!profileError && profile?.onboarding_complete) {
        return redirectWithCookies('/dashboard');
      }
    } catch (error) {
      if (!isSessionMissing(error)) {
        console.error('Profile lookup failed in proxy middleware:', error);
      }
    }
  }

  if (isAuthRoute && user) {
    try {
      const { data: profile, error: profileError } = await supabase
        .from('users')
        .select('onboarding_complete')
        .eq('id', user.id)
        .maybeSingle();

      if (!profileError) {
        return redirectWithCookies(
          profile?.onboarding_complete ? '/dashboard' : '/onboarding?step=1',
        );
      }
    } catch (error) {
      if (!isSessionMissing(error)) {
        console.error('Profile lookup failed in proxy middleware:', error);
      }
    }
  }

  return response;
}

export const config = {
  matcher: ['/dashboard/:path*', '/onboarding', '/login', '/signup'],
};
