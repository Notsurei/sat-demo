import { NextRequest } from "next/server";
import jwt from "jsonwebtoken";

import { UnauthorizedError } from "./permission";

export interface AuthUser {
  id: string;
  role: string;
  email?: string;
  plan?: string;
}

const COOKIE_NAME = "__Host-auth_token";

export function getUserFromRequest(req: NextRequest): AuthUser {
  const headerUserId = req.headers.get("x-user-id");
  const headerRole = req.headers.get("x-user-role");

  if (headerUserId && headerRole) {
    return {
      id: headerUserId,
      role: headerRole,
      email: req.headers.get("x-user-email") ?? undefined,
      plan: req.headers.get("x-user-plan") ?? undefined,
    };
  }

  const cookieToken = req.cookies.get(COOKIE_NAME)?.value;
  const authHeader = req.headers.get("authorization");
  const bearerToken = authHeader?.startsWith("Bearer ")
    ? authHeader.substring(7).trim()
    : undefined;
  const token = bearerToken || cookieToken;

  if (!token) {
    throw new UnauthorizedError("Authentication required");
  }

  const jwtSecret = process.env.JWT_SECRET;
  if (!jwtSecret) {
    console.error("[Auth] JWT_SECRET missing");
    throw new UnauthorizedError("Server error");
  }

  try {
    const decoded = jwt.verify(token, jwtSecret, {
      algorithms: ["HS256"],
    }) as {
      userId?: string;
      id?: string;
      email?: string;
      role?: string;
      plan?: string;
      sessionId?: string;
    };

    const userId = decoded.userId || decoded.id;
    if (!userId || !decoded.role) {
      throw new UnauthorizedError("Invalid token payload");
    }

    return {
      id: userId,
      role: decoded.role,
      email: decoded.email,
      plan: decoded.plan,
    };
  } catch (error) {
    if (error instanceof UnauthorizedError) throw error;
    throw new UnauthorizedError("Invalid or expired token");
  }
}

export async function getAuthenticatedUserId(
  req: Request,
): Promise<string | null> {
  try {
    const user = getUserFromRequest(req as NextRequest);
    return user.id;
  } catch {
    return null;
  }
}
