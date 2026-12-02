import type { User } from '@prisma/client';
import { prisma } from '../../infrastructure/database/prisma';

export async function findUserByGoogleSubject(subject: string): Promise<User | null> {
  const account = await prisma.oAuthAccount.findUnique({
    where: { provider_providerAccountId: { provider: 'GOOGLE', providerAccountId: subject } },
    include: { user: true },
  });
  return account?.user ?? null;
}

// User and link in one statement, so neither can exist without the other.
export function createUserWithGoogle(input: {
  email: string;
  name: string;
  subject: string;
}): Promise<User> {
  return prisma.user.create({
    data: {
      email: input.email,
      name: input.name,
      emailVerifiedAt: new Date(),
      oauthAccounts: { create: { provider: 'GOOGLE', providerAccountId: input.subject } },
    },
  });
}

// Attach Google to an existing account. If its email was never verified, the
// person now signing in is the first to prove they own the address, and
// whoever registered it may have been someone else. So everything that person
// could still use goes: password, sessions and emailed links. All in one
// transaction, so the account is never linked while the old password works.
export function linkGoogleAccount(input: {
  userId: string;
  name: string;
  subject: string;
}): Promise<User> {
  return prisma.$transaction(async (tx) => {
    const now = new Date();
    // Conditional update: decides "was it unverified?" and takes it over in
    // one step, with no gap between the check and the change.
    const takenOver = await tx.user.updateMany({
      where: { id: input.userId, emailVerifiedAt: null },
      data: { emailVerifiedAt: now, passwordHash: null, name: input.name },
    });
    if (takenOver.count === 1) {
      await tx.refreshToken.updateMany({
        where: { userId: input.userId, revokedAt: null },
        data: { revokedAt: now },
      });
      await tx.passwordResetToken.updateMany({
        where: { userId: input.userId, usedAt: null },
        data: { usedAt: now },
      });
      await tx.emailVerificationToken.updateMany({
        where: { userId: input.userId, usedAt: null },
        data: { usedAt: now },
      });
    }
    await tx.oAuthAccount.create({
      data: { userId: input.userId, provider: 'GOOGLE', providerAccountId: input.subject },
    });
    return tx.user.findUniqueOrThrow({ where: { id: input.userId } });
  });
}
