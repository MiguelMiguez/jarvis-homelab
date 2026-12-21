import 'reflect-metadata';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { parseArgs } from 'node:util';
import { AuditModule } from '../audit/audit.module.js';
import { AuditService } from '../audit/audit.service.js';
import { PasswordService } from '../auth/password.service.js';
import { UsersService } from '../auth/users.service.js';
import { AppConfigModule } from '../config/app-config.module.js';
import { DatabaseModule } from '../database/database.module.js';

@Module({
  imports: [AppConfigModule, DatabaseModule, AuditModule],
  providers: [UsersService, PasswordService],
})
class CreateAdminModule {}

const USAGE = `Usage: node dist/cli/create-admin.js --username <name> [--display-name <name>]
The password is read from stdin (never from arguments, so it does not end up in shell history):
  PowerShell 7: Read-Host -MaskInput | node dist/cli/create-admin.js --username miguel
  bash:         read -rs P && printf '%s' "$P" | node dist/cli/create-admin.js --username miguel
  Container:    docker compose exec -T api node dist/cli/create-admin.js --username miguel  (password on stdin)`;

async function readStdin(): Promise<string> {
  if (process.stdin.isTTY) throw new Error('Pipe the password through stdin.\n' + USAGE);
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString('utf8').replace(/\r?\n$/, '');
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: { username: { type: 'string' }, 'display-name': { type: 'string' } },
  });
  if (!values.username) throw new Error(USAGE);
  const password = await readStdin();

  const app = await NestFactory.createApplicationContext(CreateAdminModule, {
    logger: ['error', 'warn'],
  });
  try {
    const user = await app.get(UsersService).create({
      username: values.username,
      displayName: values['display-name'] ?? values.username,
      password,
      role: 'admin',
    });
    await app.get(AuditService).record({
      actor: { type: 'system' },
      action: 'user.create',
      outcome: 'success',
      target: { type: 'user', id: user.id },
      metadata: { username: user.username, role: user.role, via: 'cli' },
    });
    process.stdout.write(`Admin user "${user.username}" created (${user.id}).\n`);
  } finally {
    await app.close();
  }
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
