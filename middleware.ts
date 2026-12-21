import { type NextRequest, NextResponse } from "next/server";

const SESSION_COOKIE_NAMES = [
  "__Secure-authjs.session-token",
  "authjs.session-token",
  "__Secure-next-auth.session-token",
  "next-auth.session-token",
];

function hasSessionCookie(request: NextRequest): boolean {
  return SESSION_COOKIE_NAMES.some((name) => {
    const cookie = request.cookies.get(name);
    return Boolean(cookie?.value && cookie.value.trim().length > 0);
  });
}

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;

  // Redirect unauthenticated /admin/** page requests to /admin/login.
  // lib/auth.ts imports PrismaAdapter/db and cannot run on the Edge runtime,
  // so middleware performs a lightweight session-cookie presence check as
  // defense-in-depth while server layouts and /api/admin/** enforce full DB auth.
  const isAdminPage =
    (pathname === "/admin" || pathname.startsWith("/admin/")) &&
    pathname !== "/admin/login" &&
    !pathname.startsWith("/admin/login/");

  if (isAdminPage && !hasSessionCookie(request)) {
    const loginUrl = new URL("/admin/login", request.url);
    loginUrl.searchParams.set("callbackUrl", pathname);
    return NextResponse.redirect(loginUrl);
  }

  return NextResponse.next({
    request: {
      headers: request.headers,
    },
  });
}

export const config = {
  matcher: [
    /*
     * Match all request paths except for the ones starting with:
     * - api (API routes enforce their own auth)
     * - _next/static (static files)
     * - _next/image (image optimization files)
     * - favicon.ico (favicon file)
     * - images, png, jpg, etc.
     */
    "/((?!api|_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)",
  ],
};
