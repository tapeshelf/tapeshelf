import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Redis } from 'ioredis';

import { AppException } from '../../common/errors/app.exception.js';
import { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../infra/prisma/prisma.service.js';
import { REDIS_CLIENT } from '../../infra/redis/redis.module.js';
import { StorageService } from '../../infra/storage/storage.service.js';
import { publishSessionsRevoked } from '../../infra/ws/ws-events.js';
import { AccountsService } from '../accounts/accounts.service.js';
import { AuditService } from '../audit/audit.service.js';
import type { AdminBulkResultDto, AdminDeleteRowsDto } from './admin.dto.js';

const LOG = {
  support: ['support.delete', 'ticket'],
  reports: ['report.delete', 'report'],
  requests: ['request.delete', 'request'],
  audit: ['audit.delete', 'audit'],
} as const;

/** Only act on the confirmed snapshot. An ID that disappeared is never replaced with another row. */
@Injectable()
export class AdminBulkService {
  private readonly logger = new Logger(AdminBulkService.name);
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly accounts: AccountsService,
    private readonly storage: StorageService,
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
  ) {}

  async remove(
    actorId: string,
    dto: AdminDeleteRowsDto,
  ): Promise<AdminBulkResultDto> {
    const ids = [...new Set(dto.ids.map((id) => id.toLowerCase()))];
    const { target } = dto;
    if (target === 'users') {
      // Each account has its own lifecycle, transaction, audit entry and post-commit work.
      const skipped: string[] = [];
      for (const id of ids) {
        if (id === actorId) {
          skipped.push(id);
          continue;
        }
        try {
          await this.accounts.delete(actorId, id);
        } catch (e) {
          if (!(e instanceof AppException)) throw e;
          skipped.push(id);
        }
      }
      return { done: ids.length - skipped.length, skipped };
    }

    if (target === 'sessions') {
      const userId = dto.userId!;
      const revoked = await this.prisma.$transaction(async (tx) => {
        const rows = await tx.session.updateManyAndReturn({
          where: {
            userId,
            user: { role: { not: 'ADMIN' } },
            id: { in: ids },
            revokedAt: null,
            expiresAt: { gt: new Date() },
          },
          data: { revokedAt: new Date() },
          select: { id: true },
        });
        const sessionIds = rows.map((r) => r.id);
        if (sessionIds.length)
          await this.audit.log(
            {
              actorId,
              action: 'sessions.revoke',
              targetType: 'user',
              targetId: userId,
              meta: { sessionIds },
            },
            tx,
          );
        return sessionIds;
      });
      if (revoked.length)
        await publishSessionsRevoked(this.redis, userId, {
          sessionIds: revoked,
        });
      return {
        done: revoked.length,
        skipped: ids.filter((id) => !revoked.includes(id)),
      };
    }

    const keys: string[] = [];
    const removed = await this.prisma.$transaction(async (tx) => {
      const selected = Prisma.join(ids.map((id) => Prisma.sql`${id}::uuid`));
      let rows: { id: string }[];
      switch (target) {
        case 'support': {
          // A concurrent reply must finish before we collect the attachments, or fail its FK.
          await tx.$queryRaw`SELECT id FROM "SupportTicket" WHERE id IN (${selected}) ORDER BY id FOR UPDATE`;
          const pictures = await tx.supportAttachment.findMany({
            where: { message: { ticketId: { in: ids } } },
            select: { key: true },
          });
          keys.push(...pictures.map((p) => p.key));
          rows =
            await tx.$queryRaw`DELETE FROM "SupportTicket" WHERE id IN (${selected}) RETURNING id`;
          break;
        }
        case 'reports':
          rows =
            await tx.$queryRaw`DELETE FROM "Report" WHERE id IN (${selected}) RETURNING id`;
          break;
        case 'requests':
          // Keep the deal while it controls guest access or holds an unpublished guest upload.
          rows =
            await tx.$queryRaw`DELETE FROM "VideoRequest" r WHERE r.id IN (${selected})
            AND (r."guestAccessUntil" IS NULL OR r."guestAccessUntil" <= now())
            AND NOT EXISTS (SELECT 1 FROM "Video" v WHERE v."dealId" = r.id AND v."deletedAt" IS NULL)
            AND NOT EXISTS (SELECT 1 FROM "User" u WHERE u.id = r."requesterId" AND u.status = 'GUEST'
              AND r.status IN ('OPEN', 'DRAFT', 'ACCEPTED') AND r."guestAccessUntil" IS NULL)
            RETURNING id`;
          break;
        case 'audit':
          rows =
            await tx.$queryRaw`DELETE FROM "AuditLog" WHERE id IN (${selected}) RETURNING id`;
          break;
      }
      const deleted = rows.map((r) => r.id);
      const [action, targetType] = LOG[target];
      if (deleted.length)
        await this.audit.log(
          { actorId, action, targetType, meta: { ids: deleted } },
          tx,
        );
      return deleted;
    });
    if (keys.length)
      await this.storage
        .deleteObjects('private', keys)
        .catch((e: Error) =>
          this.logger.warn(`Support pictures remain: ${e.message}`),
        );
    return {
      done: removed.length,
      skipped: ids.filter((id) => !removed.includes(id)),
    };
  }
}
