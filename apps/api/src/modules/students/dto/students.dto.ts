import {
  LEDGER_TYPES,
  type TransactionsQuery,
  type CreateStudentDto,
  type ImportStudentsDto,
  type SetPinDto,
  type StudentsQuery,
  type UpdateStudentDto,
} from '@schoolcoin/types';
import { dateRangeQuery, pageQuery } from '../../../common/http/query';
import { z } from '../../../common/zod';

export const listStudentsQuery = z.object({
  ...pageQuery.shape,
  search: z.string().trim().max(100).optional(),
  className: z.string().trim().max(40).optional(),
  active: z.stringbool().optional(),
});
export type ListStudentsQuery = z.infer<typeof listStudentsQuery>;

export const childTransactionsQuery = z.object({
  ...pageQuery.shape,
  ...dateRangeQuery.shape,
  type: z.enum(LEDGER_TYPES).optional(),
}) satisfies z.ZodType<TransactionsQuery>;
export type ChildTransactionsQuery = z.infer<typeof childTransactionsQuery>;

export const _assertStudentsQuery: StudentsQuery = {} as ListStudentsQuery;

export const createStudentSchema = z
  .object({
    studentCode: z.string().trim().min(1).max(30),
    fullName: z.string().trim().min(1).max(100),
    className: z.string().trim().min(1).max(20),
    photoUrl: z.string().trim().max(500).nullable().optional(),
  })
  .openapi('CreateStudentDto') satisfies z.ZodType<CreateStudentDto>;

export const updateStudentSchema = z
  .object({
    studentCode: z.string().trim().min(1).max(30).optional(),
    fullName: z.string().trim().min(1).max(100).optional(),
    className: z.string().trim().min(1).max(20).optional(),
    photoUrl: z.string().trim().max(500).nullable().optional(),
    active: z.boolean().optional(),
  })
  .openapi('UpdateStudentDto') satisfies z.ZodType<UpdateStudentDto>;

export const importStudentsSchema = z
  .object({
    csv: z.string().min(1).max(200_000),
  })
  .openapi('ImportStudentsDto') satisfies z.ZodType<ImportStudentsDto>;

export const setPinSchema = z
  .object({
    pin: z
      .string()
      .regex(/^\d{4}$/, 'PIN must be 4 digits')
      .openapi({ description: '4-digit student PIN' }),
  })
  .openapi('SetPinDto') satisfies z.ZodType<SetPinDto>;
