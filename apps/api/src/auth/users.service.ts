import { ConflictException, Injectable } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service.js';
import type { User, UserRole } from '../generated/prisma/client.js';
import {
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  USERNAME_PATTERN,
} from './auth.constants.js';
import { PasswordService } from './password.service.js';

export interface CreateUserInput {
  username: string;
  displayName: string;
  password: string;
  role: UserRole;
}

export function normalizeUsername(raw: string): string {
  return raw.trim().toLowerCase();
}

/** Throws a message describing the first policy violation, or returns undefined. */
export function passwordPolicyViolation(password: string): string | undefined {
  if (password.length < PASSWORD_MIN_LENGTH) {
    return `Password must have at least ${PASSWORD_MIN_LENGTH} characters`;
  }
  if (password.length > PASSWORD_MAX_LENGTH) {
    return `Password must have at most ${PASSWORD_MAX_LENGTH} characters`;
  }
  return undefined;
}

@Injectable()
export class UsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly passwords: PasswordService,
  ) {}

  async create(input: CreateUserInput): Promise<User> {
    const username = normalizeUsername(input.username);
    if (!USERNAME_PATTERN.test(username)) {
      throw new Error('Username must be 3-64 chars: a-z, 0-9, ".", "_", "-" (starting with a letter or digit)');
    }
    const violation = passwordPolicyViolation(input.password);
    if (violation) throw new Error(violation);
    const displayName = input.displayName.trim().slice(0, 128) || username;

    try {
      return await this.prisma.user.create({
        data: {
          username,
          displayName,
          passwordHash: await this.passwords.hash(input.password),
          role: input.role,
        },
      });
    } catch (error) {
      if ((error as { code?: string }).code === 'P2002') {
        throw new ConflictException(`User "${username}" already exists`);
      }
      throw error;
    }
  }
}
