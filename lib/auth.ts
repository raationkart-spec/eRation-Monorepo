import NextAuth from "next-auth";
import Google from "next-auth/providers/google";
import Credentials from "next-auth/providers/credentials";
import { PrismaAdapter } from "@auth/prisma-adapter";
import { db } from "./db";
import { rateLimitAsync } from "./rateLimit";
import { getBootstrapAdminCredentials } from "./auth/bootstrap";
import { verifyEmailOtp } from "./auth/otp";
import { syncSessionUser } from "./auth/session";
import type { Role } from "@prisma/client";

const authSecret = process.env.NEXTAUTH_SECRET || process.env.AUTH_SECRET;
if (!authSecret) {
  if (process.env.NODE_ENV === "production") {
    throw new Error("NEXTAUTH_SECRET (or AUTH_SECRET) must be set in production");
  }
  console.warn(
    "NEXTAUTH_SECRET is not set — using an insecure development-only fallback secret."
  );
}

export const { handlers, auth, signIn, signOut } = NextAuth({
  adapter: PrismaAdapter(db),
  session: { strategy: "jwt" },
  trustHost: true,
  secret: authSecret || "dev-only-insecure-secret-do-not-use-in-production",
  providers: [
    Google({
      clientId: process.env.GOOGLE_CLIENT_ID || process.env.AUTH_GOOGLE_ID,
      clientSecret:
        process.env.GOOGLE_CLIENT_SECRET || process.env.AUTH_GOOGLE_SECRET,
      authorization: {
        params: {
          prompt: "select_account",
          access_type: "offline",
          response_type: "code",
        },
      },
      allowDangerousEmailAccountLinking: true,
    }),
    Credentials({
      id: "email-otp",
      name: "Email OTP",
      credentials: {
        email: { label: "Email Address", type: "email" },
        otp: { label: "OTP Code", type: "text" },
      },
      async authorize(credentials) {
        const email = credentials?.email as string;
        const otp = credentials?.otp as string;
        if (!email || !otp) return null;

        const cleanEmail = email.toLowerCase().trim();

        if (!(await rateLimitAsync(`login-otp:${cleanEmail}`, 10, 15 * 60 * 1000))) return null;

        const isValid = await verifyEmailOtp(cleanEmail, otp);
        if (!isValid) return null;

        let user = await db.user.findUnique({ where: { email: cleanEmail } });

        if (!user) {
          user = await db.user.create({
            data: {
              email: cleanEmail,
              name: cleanEmail.split("@")[0],
              role: "CUSTOMER",
            },
          });
        }

        return {
          id: user.id,
          name: user.name,
          email: user.email,
          image: user.image,
          role: user.role,
        };
      },
    }),
    Credentials({
      id: "pos-switch",
      name: "Switch POS cashier",
      credentials: { userId: {}, terminalId: {}, pin: {} },
      async authorize(credentials) {
        const session = await auth();
        const current = session?.user as { id?: string; role?: Role; isActive?: boolean } | undefined;
        if (!current?.id || !current.isActive || !["ADMIN", "MANAGER", "CASHIER"].includes(current.role ?? "")) return null;
        const { userId, terminalId, pin } = credentials ?? {};
        if (typeof userId !== "string" || typeof terminalId !== "string" || typeof pin !== "string" || !/^\d{4,6}$/.test(pin)) return null;
        const terminal = await db.terminal.findFirst({
          where: { id: terminalId, pairingCodeHash: null, shifts: { none: { status: "OPEN", cashierId: { not: userId } } } },
          select: { id: true },
        });
        if (!terminal) return null;
        const target = await db.user.findFirst({ where: { id: userId, role: "CASHIER", isActive: true } });
        if (!target) return null;
        if (!(await rateLimitAsync(`pos-switch:${current.id}`, 20, 60_000))) return null;
        if (!(await rateLimitAsync(`pos-switch:${current.id}:${userId}`, 10, 15 * 60_000))) return null;
        const { verifyStaffPin } = await import("./pos/pin");
        const verified = await verifyStaffPin(target.id, pin, { actorId: current.id }).catch(() => null);
        if (verified?.user.role !== "CASHIER") return null;
        return { id: target.id, name: target.name, email: target.email, role: "CASHIER" };
      },
    }),
    Credentials({
      id: "admin",
      name: "Staff Login",
      credentials: {
        email: { label: "Staff Email", type: "email" },
        password: { label: "Password", type: "password" },
      },
      async authorize(credentials) {
        const email = credentials?.email as string;
        const password = credentials?.password as string;
        if (!email || !password) return null;

        const cleanEmail = email.toLowerCase().trim();

        if (!(await rateLimitAsync(`staff-login:${cleanEmail}`, 10, 15 * 60 * 1000))) {
          return null;
        }

        const bootstrapAdmin = getBootstrapAdminCredentials();

        // 1. Check bootstrap environment-configured admin
        if (
          bootstrapAdmin &&
          cleanEmail === bootstrapAdmin.email &&
          password === bootstrapAdmin.password
        ) {
          let user = await db.user.findUnique({
            where: { email: bootstrapAdmin.email },
          });

          if (!user) {
            user = await db.user.create({
              data: {
                email: bootstrapAdmin.email,
                name: "Store Admin",
                role: "ADMIN",
                isActive: true,
              },
            });
          } else if (user.role !== "ADMIN" || !user.isActive) {
            user = await db.user.update({
              where: { id: user.id },
              data: { role: "ADMIN", isActive: true },
            });
          }

          return {
            id: user.id,
            name: user.name,
            email: user.email,
            image: user.image,
            role: user.role,
          };
        }

        // 2. Check provisioned staff member (ADMIN, MANAGER, CASHIER) in PostgreSQL
        const staffUser = await db.user.findUnique({
          where: { email: cleanEmail },
        });

        if (
          staffUser &&
          staffUser.isActive &&
          staffUser.passwordHash &&
          ["ADMIN", "MANAGER", "CASHIER"].includes(staffUser.role)
        ) {
          const { verifyPassword } = await import("./auth/password");
          const isValid = verifyPassword(password, staffUser.passwordHash);

          if (isValid) {
            return {
              id: staffUser.id,
              name: staffUser.name,
              email: staffUser.email,
              image: staffUser.image,
              role: staffUser.role,
            };
          }
        }

        return null;
      },
    }),
  ],
  callbacks: {
    async jwt({ token, user }) {
      if (user) {
        token.id = user.id;
        token.role = (user as { role?: Role }).role || "CUSTOMER";
      }
      return token;
    },
    async session({ session, token }) {
      return await syncSessionUser(session, token);
    },
  },
  pages: {
    signIn: "/login",
  },
});
