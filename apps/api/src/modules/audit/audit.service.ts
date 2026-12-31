import type { Prisma, PrismaClient } from '@prisma/client';
import type { AuditLog, AuditLogPage } from '@schoolcoin/types';
import { dateRange, paginate } from '../../common/http/query';
import { prisma } from '../../prisma';
import type { SearchAuditQuery } from './dto/audit.dto';

const withActor = {
  actor: { select: { fullName: true } },
} satisfies Prisma.AuditLogInclude;

type AuditRow = Prisma.AuditLogGetPayload<{ include: typeof withActor }>;

function asRecord(value: Prisma.JsonValue | null): Record<string, unknown> | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function toAuditLog(row: AuditRow): AuditLog {
  return {
    id: row.id.toString(),
    actorId: row.actorId,
    actorName: row.actor?.fullName ?? null,
    action: row.action,
    entity: row.entity,
    entityId: row.entityId,
    before: asRecord(row.before),
    after: asRecord(row.after),
    ip: row.ip,
    createdAt: row.createdAt.toISOString(),
  };
}

/** BE-4 — FR-AUD-02: audit log query with actor, action prefix, entity and Vietnam date filters. */
export class AuditService {
  constructor(private readonly prisma: PrismaClient) {}

  /** FR-AUD-02 */
  async search(query: SearchAuditQuery): Promise<AuditLogPage> {
    const where: Prisma.AuditLogWhereInput = {};

    if (query.actorId) {
      where.actorId = query.actorId;
    }

    if (query.entity) {
      where.entity = { equals: query.entity, mode: 'insensitive' };
    }

    if (query.action) {
      const prefixes = query.action
        .split(',')
        .map((part) => part.trim())
        .filter(Boolean);
      if (prefixes.length === 1) {
        where.action = { startsWith: prefixes[0], mode: 'insensitive' };
      } else if (prefixes.length > 1) {
        where.OR = prefixes.map((prefix) => ({
          action: { startsWith: prefix, mode: 'insensitive' },
        }));
      }
    }

    const createdAt = dateRange(query);
    if (createdAt.gte || createdAt.lt) {
      where.createdAt = createdAt;
    }

    const page = await paginate(
      query,
      (args) =>
        this.prisma.auditLog.findMany({
          where,
          include: withActor,
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          ...args,
        }),
      () => this.prisma.auditLog.count({ where }),
    );

    return {
      ...page,
      items: page.items.map(toAuditLog),
    };
  }
}

export const auditService = new AuditService(prisma);
