import { logger } from "@/lib/logger";
import { NextRequest, NextResponse } from "next/server";
import { sendOtpEmail } from "@/lib/mailer";
import { getClientIp, rateLimitAsync } from "@/lib/rateLimit";
import { issueEmailOtp } from "@/lib/auth/otp";

/**
 * Alias route: POST /api/auth/otp
 * Delegated from legacy mobile APK builds that call /api/auth/otp.
 * Forwards to the canonical /api/auth/send-otp logic.
 */
export async function POST(request: NextRequest) {
  try {
    const { email } = await request.json();

    if (!email || !/^\S+@\S+\.\S+$/.test(email)) {
      return NextResponse.json(
        { error: "Please enter a valid email address" },
        { status: 400 }
      );
    }

    const cleanEmail = email.toLowerCase().trim();

    if (!(await rateLimitAsync(`send-otp:ip:${getClientIp(request)}`, 20, 15 * 60 * 1000))) {
      return NextResponse.json({ error: "Too many requests. Please try again later." }, { status: 429 });
    }

    if (!(await rateLimitAsync(`send-otp:${cleanEmail}`, 5, 15 * 60 * 1000))) {
      return NextResponse.json(
        { error: "Too many OTP requests. Please try again later." },
        { status: 429 }
      );
    }

    const { otp, isReviewAccount } = await issueEmailOtp(cleanEmail);

    if (!isReviewAccount) {
      await sendOtpEmail(cleanEmail, otp);
    }

    return NextResponse.json({
      success: true,
      message: `OTP sent to ${cleanEmail}`,
    });
  } catch (error) {
    logger.error({ err: error }, "POST /api/auth/otp (alias) error");
    return NextResponse.json(
      { error: "Failed to send OTP email" },
      { status: 500 }
    );
  }
}
