import crypto from "node:crypto";
import { hashPassword } from "better-auth/crypto";
import { prisma } from "@/lib/db";

export interface CreateInternalUserInput {
  name: string;
  email: string;
  password: string;
  role: "ADMIN" | "CASHIER";
}

/**
 * Create a credential user and linked Better Auth Account inside a transaction.
 * Used by trusted admin user creation and initial setup when public sign-up is disabled.
 */
export async function createInternalUser(input: CreateInternalUserInput) {
  const hashedPassword = await hashPassword(input.password);
  const userId = crypto.randomBytes(12).toString("hex");

  return prisma.$transaction(async (tx) => {
    const user = await tx.user.create({
      data: {
        id: userId,
        name: input.name,
        email: input.email,
        role: input.role,
        emailVerified: true,
      },
      select: {
        id: true,
        email: true,
        name: true,
        role: true,
        createdAt: true,
      },
    });

    await tx.account.create({
      data: {
        userId: user.id,
        accountId: user.id,
        providerId: "credential",
        password: hashedPassword,
      },
    });

    return user;
  });
}
