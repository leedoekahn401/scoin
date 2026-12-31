import type {
  MenuCategory as PrismaMenuCategory,
  MenuItem as PrismaMenuItem,
  PrismaClient,
} from '@prisma/client';
import type {
  CreateCategoryDto,
  CreateMenuItemDto,
  MenuCategory,
  MenuCategoryWithItems,
  MenuItem,
  UpdateCategoryDto,
  UpdateMenuItemDto,
} from '@schoolcoin/types';
import { ensureFound } from '../../common/errors/http-errors';
import { Audited } from '../../common/http/audited';
import { vnToday } from '../../common/utils/vn-day';
import { prisma } from '../../prisma';
import type { ListMenuItemsQuery } from './dto/menu.dto';

function toMenuCategory(category: PrismaMenuCategory): MenuCategory {
  return {
    id: category.id,
    name: category.name,
    sortOrder: category.sortOrder,
    archived: category.archived,
  };
}

function toMenuItem(item: PrismaMenuItem): MenuItem {
  return {
    id: item.id,
    categoryId: item.categoryId,
    name: item.name,
    priceCredits: item.priceCredits,
    imageUrl: item.imageUrl,
    available: item.available,
    soldOutDate: item.soldOutDate?.toISOString().slice(0, 10) ?? null,
    archived: item.archived,
  };
}

/** BE-4 — categories, items, sold-out. */
export class MenuService {
  constructor(private readonly prisma: PrismaClient) {}

  /** FR-MENU-01: every category with every item, archived included (contract: admin.listMenu). */
  async listCategories(): Promise<MenuCategoryWithItems[]> {
    const categories = await this.prisma.menuCategory.findMany({
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      include: { items: { orderBy: [{ name: 'asc' }, { id: 'asc' }] } },
    });
    return categories.map((category) => ({
      ...toMenuCategory(category),
      items: category.items.map(toMenuItem),
    }));
  }

  /** FR-MENU-01 */
  async createCategory(dto: CreateCategoryDto): Promise<MenuCategory> {
    const sortOrder =
      dto.sortOrder ??
      ((await this.prisma.menuCategory.aggregate({ _max: { sortOrder: true } }))._max.sortOrder ??
        -1) + 1;

    const created = await this.prisma.menuCategory.create({
      data: { name: dto.name, sortOrder },
    });
    return toMenuCategory(created);
  }

  /** FR-MENU-01 */
  async updateCategory(id: string, dto: UpdateCategoryDto): Promise<Audited<MenuCategory>> {
    const current = ensureFound(
      await this.prisma.menuCategory.findUnique({ where: { id } }),
      'Menu category',
    );
    const updated = await this.prisma.menuCategory.update({
      where: { id },
      data: {
        ...(dto.name !== undefined && { name: dto.name }),
        ...(dto.sortOrder !== undefined && { sortOrder: dto.sortOrder }),
        ...(dto.archived !== undefined && { archived: dto.archived }),
      },
    });
    return new Audited(toMenuCategory(updated), toMenuCategory(current));
  }

  /** FR-MENU-01 */
  async listItems(query: ListMenuItemsQuery): Promise<MenuItem[]> {
    const items = await this.prisma.menuItem.findMany({
      where: {
        categoryId: query.categoryId,
        archived: query.archived,
        available: query.available,
      },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
    });
    return items.map(toMenuItem);
  }

  /** FR-MENU-01 */
  async createItem(dto: CreateMenuItemDto): Promise<MenuItem> {
    ensureFound(
      await this.prisma.menuCategory.findUnique({ where: { id: dto.categoryId } }),
      'Menu category',
    );
    const created = await this.prisma.menuItem.create({
      data: {
        categoryId: dto.categoryId,
        name: dto.name,
        priceCredits: dto.priceCredits,
        imageUrl: dto.imageUrl ? dto.imageUrl : null,
        available: dto.available ?? true,
      },
    });
    return toMenuItem(created);
  }

  /**
   * FR-MENU-01, FR-MENU-02, BR-13: price changes apply to new orders only; past orders keep
   * snapshots.
   */
  async updateItem(id: string, dto: UpdateMenuItemDto): Promise<Audited<MenuItem>> {
    const current = ensureFound(
      await this.prisma.menuItem.findUnique({ where: { id } }),
      'Menu item',
    );
    if (dto.categoryId !== undefined) {
      ensureFound(
        await this.prisma.menuCategory.findUnique({ where: { id: dto.categoryId } }),
        'Menu category',
      );
    }

    const updated = await this.prisma.menuItem.update({
      where: { id },
      data: {
        ...(dto.categoryId !== undefined && { categoryId: dto.categoryId }),
        ...(dto.name !== undefined && { name: dto.name }),
        ...(dto.priceCredits !== undefined && { priceCredits: dto.priceCredits }),
        ...(dto.imageUrl !== undefined && { imageUrl: dto.imageUrl ? dto.imageUrl : null }),
        ...(dto.available !== undefined && { available: dto.available }),
        ...(dto.archived !== undefined && { archived: dto.archived }),
      },
    });
    return new Audited(toMenuItem(updated), toMenuItem(current));
  }

  /** FR-MENU-03: mark or clear sold-out for the current Asia/Ho_Chi_Minh calendar day only. */
  async setSoldOut(id: string, soldOut: boolean, now: Date = new Date()): Promise<MenuItem> {
    ensureFound(await this.prisma.menuItem.findUnique({ where: { id } }), 'Menu item');
    const updated = await this.prisma.menuItem.update({
      where: { id },
      data: { soldOutDate: soldOut ? vnToday(now) : null },
    });
    return toMenuItem(updated);
  }
}

export const menuService = new MenuService(prisma);
