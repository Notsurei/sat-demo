import { NextRequest, NextResponse } from "next/server";
import { verify, JwtPayload } from "jsonwebtoken";
import createIntlMiddleware from "next-intl/middleware";

import { prisma } from "@/app/api/util/prisma";
import { routing } from "./i18n/routing";

const PUBLIC_ROUTES = new Set([
  "/api/auth/signin",
  "/api/auth/signup",
  "/api/auth/logout",
  "/api/auth/check-auth",
  "/api/auth/verify-email",
  "/api/auth/resend-verification",
  "/api/auth/forgot-password",
  "/api/auth/email-forgot-password",
  "/api/auth/email-reset-password",
]);

const PUBLIC_PREFIXES = ["/api/auth/"] as const;

function isPublicRoute(pathname: string): boolean {
  if (PUBLIC_ROUTES.has(pathname)) return true;
  return PUBLIC_PREFIXES.some((prefix) => pathname.startsWith(prefix));
}

function unauthorized(message = "Unauthorized", code = "UNAUTHORIZED") {
  return NextResponse.json(
    { success: false, error: message, code },
    { status: 401 },
  );
}

function isJwtPayload(value: string | JwtPayload): value is JwtPayload {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

async function handleApiAuth(req: NextRequest): Promise<NextResponse> {
  const pathname = req.nextUrl.pathname;

  if (isPublicRoute(pathname)) {
    return NextResponse.next();
  }

  const cookieToken = req.cookies.get("__Host-auth_token")?.value;

  const authorization = req.headers.get("authorization");
  const bearerToken = authorization?.startsWith("Bearer ")
    ? authorization.slice(7).trim()
    : undefined;

  const token = bearerToken || cookieToken;

  if (!token) return unauthorized();

  const jwtSecret = process.env.JWT_SECRET;
  if (!jwtSecret) {
    console.error("[Middleware] JWT_SECRET is missing");
    return NextResponse.json(
      { success: false, error: "Internal server error" },
      { status: 500 },
    );
  }

  let decoded: string | JwtPayload;
  try {
    decoded = verify(token, jwtSecret, { algorithms: ["HS256"] });
  } catch (error) {
    if (
      error instanceof Error &&
      (error.name === "TokenExpiredError" ||
        error.name === "JsonWebTokenError" ||
        error.name === "NotBeforeError")
    ) {
      return unauthorized("Invalid or expired token", "TOKEN_INVALID");
    }
    console.error("[Middleware] JWT verification error:", error);
    return NextResponse.json(
      { success: false, error: "Internal server error" },
      { status: 500 },
    );
  }

  if (!isJwtPayload(decoded)) {
    return unauthorized("Invalid token payload", "TOKEN_INVALID");
  }

  const userId =
    typeof decoded.userId === "string"
      ? decoded.userId
      : typeof decoded.id === "string"
        ? decoded.id
        : null;

  const sessionId =
    typeof decoded.sessionId === "string" ? decoded.sessionId : null;

  if (!userId || !sessionId) {
    return unauthorized("Invalid token payload", "TOKEN_INVALID");
  }

  try {
    const session = await prisma.userSession.findUnique({
      where: { id: sessionId },
      select: {
        id: true,
        userId: true,
        revokedAt: true,
        expiresAt: true,
      },
    });

    if (!session || session.userId !== userId) {
      return unauthorized("Session not found", "SESSION_NOT_FOUND");
    }
    if (session.revokedAt) {
      return unauthorized("Session revoked", "SESSION_REVOKED");
    }
    if (session.expiresAt.getTime() <= Date.now()) {
      return unauthorized("Session expired", "SESSION_EXPIRED");
    }

    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        email: true,
        role: true,
        subscriptionPlan: true,
        isVerified: true,
      },
    });

    if (!user) return unauthorized("User not found", "USER_NOT_FOUND");

    if (!user.isVerified) {
      return NextResponse.json(
        {
          success: false,
          error: "Email not verified",
          code: "EMAIL_NOT_VERIFIED",
        },
        { status: 403 },
      );
    }

    const requestHeaders = new Headers(req.headers);
    [
      "x-user-id",
      "x-user-email",
      "x-user-role",
      "x-user-plan",
      "x-internal-secret",
    ].forEach((header) => requestHeaders.delete(header));

    requestHeaders.set("x-user-id", user.id);
    requestHeaders.set("x-user-email", user.email);
    requestHeaders.set("x-user-role", user.role);
    requestHeaders.set("x-user-plan", user.subscriptionPlan);

    return NextResponse.next({ request: { headers: requestHeaders } });
  } catch (error) {
    console.error("[Middleware] API authentication error:", error);
    return NextResponse.json(
      { success: false, error: "Internal server error" },
      { status: 500 },
    );
  }
}

const intlMiddleware = createIntlMiddleware(routing);

const NON_I18N_ROUTES = [
  "/full-test",
  "/practice",
  "/rw-module-test",
  "/math-module-test",
];

export default async function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;

  if (pathname.startsWith("/api/") || pathname === "/api") {
    return handleApiAuth(req);
  }

  if (
    NON_I18N_ROUTES.some(
      (route) => pathname === route || pathname.startsWith(`${route}/`),
    )
  ) {
    return NextResponse.next();
  }

  return intlMiddleware(req);
}

export const config = {
  matcher: [
    "/api/:path*",
    "/((?!_next/static|_next/image|_vercel|.*\\..*).*)",
  ],
};