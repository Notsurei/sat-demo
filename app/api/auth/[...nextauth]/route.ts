import NextAuth, { type NextAuthOptions } from "next-auth";
import GoogleProvider from "next-auth/providers/google";
import { randomBytes, scryptSync } from "crypto";

import { prisma } from "@/app/api/util/prisma";

const GOOGLE_CLIENT_ID = process.env.GOOGLE_CLIENT_ID;
const GOOGLE_CLIENT_SECRET = process.env.GOOGLE_CLIENT_SECRET;
const NEXTAUTH_SECRET = process.env.NEXTAUTH_SECRET;

if (!GOOGLE_CLIENT_ID || !GOOGLE_CLIENT_SECRET) {
  throw new Error(
    "[NextAuth] GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET must be set",
  );
}
if (!NEXTAUTH_SECRET) {
  throw new Error("[NextAuth] NEXTAUTH_SECRET must be set");
}

function generateOAuthPlaceholderHash(): string {
  const salt = randomBytes(16).toString("hex");
  const hash = scryptSync(randomBytes(32).toString("hex"), salt, 64).toString(
    "hex",
  );
  return `OAUTH_NO_PASSWORD$${salt}$${hash}`;
}

export const authOptions: NextAuthOptions = {
  providers: [
    GoogleProvider({
      clientId: GOOGLE_CLIENT_ID,
      clientSecret: GOOGLE_CLIENT_SECRET,
    }),
  ],
  secret: NEXTAUTH_SECRET,

  session: {
    strategy: "jwt",
    maxAge: 30 * 24 * 60 * 60,
  },

  callbacks: {
    async signIn({ user }) {
      if (!user?.email) return false;

      try {
        const existing = await prisma.user.findUnique({
          where: { email: user.email },
          select: { id: true, isVerified: true },
        });

        if (existing) {
          if (!existing.isVerified) {
            await prisma.user.update({
              where: { id: existing.id },
              data: { isVerified: true },
            });
          }
          return true;
        }

        const nameParts = (user.name ?? "").trim().split(/\s+/);
        await prisma.user.create({
          data: {
            email: user.email,
            firstName: nameParts[0] ?? "",
            lastName: nameParts.slice(1).join(" ") || "",
            isVerified: true,
            passwordHash: generateOAuthPlaceholderHash(), // ← fix
          },
        });

        return true;
      } catch (err) {
        console.error("[NextAuth] signIn sync error:", err);
        return false;
      }
    },

    async jwt({ token, user }) {
      if (user?.email) {
        const dbUser = await prisma.user.findUnique({
          where: { email: user.email },
          select: { id: true, role: true, subscriptionPlan: true },
        });
        if (dbUser) {
          token.userId = dbUser.id;
          token.role = dbUser.role;
          token.plan = dbUser.subscriptionPlan;
        }
      }
      return token;
    },

    async session({ session, token }) {
      if (session.user) {
        (session.user as { id?: string }).id = token.userId as string;
        (session.user as { role?: string }).role = token.role as string;
        (session.user as { plan?: string }).plan = token.plan as string;
      }
      return session;
    },

    async redirect({ url, baseUrl }) {
      if (url.startsWith(baseUrl)) return url;
      if (url.startsWith("/")) return `${baseUrl}${url}`;
      return `${baseUrl}/pages/home`;
    },
  },

  pages: {
    signIn: "/login",
    error: "/login",
  },

  debug: process.env.NODE_ENV === "development",
};

const handler = NextAuth(authOptions);
export { handler as GET, handler as POST };
