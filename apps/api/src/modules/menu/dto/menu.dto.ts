import type {
  CreateCategoryDto,
  CreateMenuItemDto,
  UpdateCategoryDto,
  UpdateMenuItemDto,
} from '@schoolcoin/types';
import { z } from '../../../common/zod';

export const createCategorySchema = z
  .object({
    name: z.string().trim().min(1).max(60),
    sortOrder: z.number().int().min(0).max(10_000).optional(),
  })
  .openapi('CreateCategoryDto') satisfies z.ZodType<CreateCategoryDto>;

export const updateCategorySchema = z
  .object({
    name: z.string().trim().min(1).max(60).optional(),
    sortOrder: z.number().int().min(0).max(10_000).optional(),
    archived: z.boolean().optional(),
  })
  .openapi('UpdateCategoryDto') satisfies z.ZodType<UpdateCategoryDto>;

export const listMenuItemsQuery = z.object({
  categoryId: z.guid().optional(),
  archived: z.stringbool().optional(),
  available: z.stringbool().optional(),
});
export type ListMenuItemsQuery = z.infer<typeof listMenuItemsQuery>;

export const createMenuItemSchema = z
  .object({
    categoryId: z.guid(),
    name: z.string().trim().min(1).max(80),
    priceCredits: z.number().int().min(1).max(1000),
    imageUrl: z.string().trim().max(500).nullable().optional(),
    available: z.boolean().optional(),
  })
  .openapi('CreateMenuItemDto') satisfies z.ZodType<CreateMenuItemDto>;

export const updateMenuItemSchema = z
  .object({
    categoryId: z.guid().optional(),
    name: z.string().trim().min(1).max(80).optional(),
    priceCredits: z.number().int().min(1).max(1000).optional(),
    imageUrl: z.string().trim().max(500).nullable().optional(),
    available: z.boolean().optional(),
    archived: z.boolean().optional(),
  })
  .openapi('UpdateMenuItemDto') satisfies z.ZodType<UpdateMenuItemDto>;
