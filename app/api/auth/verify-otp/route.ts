import { logger } from "@/lib/logger";
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { signMobileToken } from "@/lib/auth/mobileToken";
import { getClientIp, rateLimitAsync } from "@/lib/rateLimit";
import { verifyEmailOtp } from "@/lib/auth/otp";

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { email } = body;
    // Accept both `otp` (standard) and `code` (legacy mobile client key)
    const otp: string = body.otp || body.code;

    if (!email || !otp) {
      return NextResponse.json(
        { error: "Email and OTP are required" },
        { status: 400 }
      );
    }

    const cleanEmail = email.toLowerCase().trim();

    if (!(await rateLimitAsync(`verify-otp:ip:${getClientIp(request)}`, 60, 15 * 60 * 1000))) {
      return NextResponse.json({ error: "Too many requests. Please try again later." }, { status: 429 });
    }

    if (!(await rateLimitAsync(`verify-otp:${cleanEmail}`, 10, 15 * 60 * 1000))) {
      return NextResponse.json(
        { error: "Too many attempts. Please try again later." },
        { status: 429 }
      );
    }

    const isValid = await verifyEmailOtp(cleanEmail, otp);
    if (!isValid) {
      return NextResponse.json(
        { error: "Invalid or expired OTP. Please try again." },
        { status: 400 }
      );
    }

    const safeUserSelect = {
      id: true,
      name: true,
      email: true,
      phone: true,
      image: true,
      role: true,
    } as const;

    // Upsert user in database
    const existing = await db.user.findUnique({
      where: { email: cleanEmail },
      select: { ...safeUserSelect, emailVerified: true },
    });

    let user: {
      id: string;
      name: string | null;
      email: string | null;
      phone: string | null;
      image: string | null;
      role: string;
    };

    if (!existing) {
      user = await db.user.create({
        data: {
          email: cleanEmail,
          name: cleanEmail.split("@")[0],
          role: "CUSTOMER",
          emailVerified: new Date(),
        },
        select: safeUserSelect,
      });
    } else if (!existing.emailVerified) {
      user = await db.user.update({
        where: { id: existing.id },
        data: { emailVerified: new Date() },
        select: safeUserSelect,
      });
    } else {
      user = existing;
    }

    const token = signMobileToken({
      id: user.id,
      email: user.email,
      phone: user.phone,
      role: user.role,
    });

    return NextResponse.json({
      success: true,
      token,
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        phone: user.phone,
        image: user.image,
        role: user.role,
      },
    });
  } catch (error) {
    logger.error({ err: error }, "POST /api/auth/verify-otp error");
    return NextResponse.json(
      { error: "Failed to verify OTP" },
      { status: 500 }
    );
  }
}
