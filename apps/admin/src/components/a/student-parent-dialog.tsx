'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { useApi } from '@schoolcoin/api-client/react';
import { PASSWORD_SETUP_HOURS, Role } from '@schoolcoin/types';
import {
  Avatar,
  Button,
  EmptyState,
  Field,
  Input,
  LoadingBlock,
  Modal,
  Notice,
  PillToggle,
  SearchInput,
  cn,
  errorMessage,
  toast,
  type PillOption,
} from '@schoolcoin/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { z } from 'zod';

import { queryKeys } from '@/lib/query-keys';

type Mode = 'create' | 'existing';

const MODE_OPTIONS: readonly PillOption<Mode>[] = [
  { value: 'create', label: 'Tạo tài khoản mới' },
  { value: 'existing', label: 'Phụ huynh đã có' },
];

const CREATE_PARENT_SCHEMA = z.object({
  fullName: z.string().trim().min(1, 'Nhập họ và tên phụ huynh').max(100, 'Tên quá dài'),
  email: z.string().trim().email('Nhập email hợp lệ').max(200, 'Email quá dài'),
  phone: z.string().trim().max(30, 'Số điện thoại quá dài'),
});

type CreateParentForm = z.infer<typeof CREATE_PARENT_SCHEMA>;

export function StudentParentDialog({
  studentId,
  studentName,
  linkedParentIds,
  onClose,
}: {
  studentId: string;
  studentName: string;
  linkedParentIds: string[];
  onClose: () => void;
}) {
  const api = useApi();
  const queryClient = useQueryClient();
  const [mode, setMode] = useState<Mode>('create');
  const [search, setSearch] = useState('');
  const [selectedParentId, setSelectedParentId] = useState<string | null>(null);

  const { control, handleSubmit } = useForm<CreateParentForm>({
    resolver: zodResolver(CREATE_PARENT_SCHEMA),
    defaultValues: { fullName: '', email: '', phone: '' },
  });

  const invalidateAfterLink = () => {
    void queryClient.invalidateQueries({ queryKey: queryKeys.student(studentId) });
    void queryClient.invalidateQueries({ queryKey: queryKeys.studentsAll });
    void queryClient.invalidateQueries({ queryKey: queryKeys.usersAll });
    void queryClient.invalidateQueries({ queryKey: queryKeys.audit({}) });
  };

  const parentsQuery = useQuery({
    queryKey: queryKeys.users({ role: Role.PARENT }),
    queryFn: () => api.admin.listUsers({ role: Role.PARENT, pageSize: 100 }),
    enabled: mode === 'existing',
  });

  const createParent = useMutation({
    mutationFn: (values: CreateParentForm) =>
      api.admin.createParent({
        fullName: values.fullName,
        email: values.email,
        phone: values.phone || undefined,
        studentIds: [studentId],
      }),
    onSuccess: () => {
      toast.success('Đã tạo tài khoản và gửi email thiết lập mật khẩu');
      invalidateAfterLink();
      onClose();
    },
    onError: (err) => toast.error(errorMessage(err)),
  });

  const linkParent = useMutation({
    mutationFn: (parentId: string) => api.admin.linkParent(studentId, { parentId }),
    onSuccess: () => {
      toast.success('Đã liên kết phụ huynh');
      invalidateAfterLink();
      onClose();
    },
    onError: (err) => toast.error(errorMessage(err)),
  });

  const availableParents = useMemo(() => {
    const linked = new Set(linkedParentIds);
    const term = search.trim().toLocaleLowerCase('vi');
    return (parentsQuery.data?.items ?? []).filter((person) => {
      if (person.role !== Role.PARENT || linked.has(person.id)) return false;
      if (!term) return true;
      return `${person.fullName} ${person.email ?? ''} ${person.phone ?? ''}`
        .toLocaleLowerCase('vi')
        .includes(term);
    });
  }, [linkedParentIds, parentsQuery.data, search]);

  const busy = createParent.isPending || linkParent.isPending;

  return (
    <Modal
      open
      onClose={onClose}
      title="Thêm phụ huynh"
      description={`Liên kết tài khoản phụ huynh với ${studentName}`}
      size="md"
      closeDisabled={busy}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Hủy
          </Button>
          {mode === 'create' ? (
            <Button
              variant="primary"
              data-primary
              loading={createParent.isPending}
              onClick={handleSubmit((values) => createParent.mutate(values))}
            >
              Tạo & gửi liên kết
            </Button>
          ) : (
            <Button
              variant="primary"
              data-primary
              loading={linkParent.isPending}
              disabled={!selectedParentId}
              onClick={() => {
                if (selectedParentId) linkParent.mutate(selectedParentId);
              }}
            >
              Liên kết phụ huynh
            </Button>
          )}
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <div>
          <PillToggle
            options={MODE_OPTIONS}
            value={mode}
            onChange={setMode}
            ariaLabel="Chọn cách thêm phụ huynh"
            layoutIdPrefix="student-parent-mode"
          />
        </div>

        {mode === 'create' ? (
          <form
            onSubmit={handleSubmit((values) => createParent.mutate(values))}
            className="flex flex-col gap-4"
          >
            <Controller
              control={control}
              name="fullName"
              render={({ field, fieldState }) => (
                <Field label="Họ và tên" error={fieldState.error?.message}>
                  {(props) => (
                    <Input {...props} {...field} placeholder="VD: Nguyễn Văn An" maxLength={100} />
                  )}
                </Field>
              )}
            />
            <Controller
              control={control}
              name="email"
              render={({ field, fieldState }) => (
                <Field
                  label="Email"
                  hint="Hệ thống sẽ gửi liên kết thiết lập mật khẩu vào địa chỉ này"
                  error={fieldState.error?.message}
                >
                  {(props) => (
                    <Input
                      {...props}
                      {...field}
                      type="email"
                      autoComplete="off"
                      placeholder="phuhuynh@email.com"
                      maxLength={200}
                    />
                  )}
                </Field>
              )}
            />
            <Controller
              control={control}
              name="phone"
              render={({ field, fieldState }) => (
                <Field label="Điện thoại" optional error={fieldState.error?.message}>
                  {(props) => <Input {...props} {...field} type="tel" maxLength={30} />}
                </Field>
              )}
            />
            <Notice tone="info">
              Phụ huynh mở liên kết trong email (có hiệu lực {PASSWORD_SETUP_HOURS} giờ, dùng một
              lần) để đặt mật khẩu trước lần đăng nhập đầu tiên.
            </Notice>
          </form>
        ) : (
          <div className="flex flex-col gap-3">
            <SearchInput
              value={search}
              onChange={setSearch}
              placeholder="Tìm theo tên, email hoặc số điện thoại…"
            />

            {parentsQuery.isPending ? (
              <LoadingBlock />
            ) : parentsQuery.error ? (
              <Notice
                tone="danger"
                action={
                  <Button size="sm" onClick={() => void parentsQuery.refetch()}>
                    Thử lại
                  </Button>
                }
              >
                {errorMessage(parentsQuery.error)}
              </Notice>
            ) : availableParents.length === 0 ? (
              <EmptyState
                title="Không có phụ huynh phù hợp"
                description={
                  search
                    ? 'Thử đổi từ khóa tìm kiếm.'
                    : 'Chưa có tài khoản phụ huynh nào khác — hãy chọn Tạo tài khoản mới.'
                }
              />
            ) : (
              <div
                role="listbox"
                aria-label="Danh sách phụ huynh"
                className="workbook-scrollbar flex max-h-64 flex-col divide-y divide-border overflow-y-auto rounded-[var(--ui-radius)] border border-border"
              >
                {availableParents.map((person) => {
                  const selected = selectedParentId === person.id;
                  return (
                    <button
                      key={person.id}
                      type="button"
                      role="option"
                      aria-selected={selected}
                      onClick={() => setSelectedParentId(person.id)}
                      className={cn(
                        'workbook-press flex items-center justify-between gap-3 px-3.5 py-2.5 text-left',
                        selected
                          ? 'bg-brand-tint text-ink-fg'
                          : 'bg-surface-white text-ink-fg hover:bg-paper-bg',
                      )}
                    >
                      <span className="flex min-w-0 items-center gap-2.5">
                        <Avatar name={person.fullName} size="xs" />
                        <span className="min-w-0">
                          <span className="block truncate text-sm font-medium">
                            {person.fullName}
                          </span>
                          <span className="block truncate font-mono text-xs text-ink-muted">
                            {person.email ?? '—'}
                          </span>
                        </span>
                      </span>
                      {person.phone && (
                        <span className="tabular shrink-0 text-xs text-ink-muted">
                          {person.phone}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>
    </Modal>
  );
}
