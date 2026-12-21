import { db } from "@/lib/db";

export const DELETED_USER_NAME = "Deleted user";
export const MASKED_PHONE = "XXXXXXXXXX";

/**
 * DPDP erasure: anonymises the user, removes addresses/sessions/accounts and
 * masks PII on their orders (orders are kept for tax/accounting).
 */
export async function anonymizeUser(userId: string): Promise<void> {
  await db.$transaction(async (tx) => {
    await tx.order.updateMany({
      where: { userId },
      data: { customerName: DELETED_USER_NAME, customerPhone: MASKED_PHONE },
    });
    await tx.address.deleteMany({ where: { userId } });
    await tx.session.deleteMany({ where: { userId } });
    await tx.account.deleteMany({ where: { userId } });
    await tx.user.update({
      where: { id: userId },
      data: {
        name: DELETED_USER_NAME,
        email: null,
        phone: null,
        image: null,
        passwordHash: null,
        isActive: false,
      },
    });
  });
}
