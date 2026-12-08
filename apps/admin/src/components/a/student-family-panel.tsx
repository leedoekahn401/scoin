'use client';

import { useApi, useSession } from '@schoolcoin/api-client/react';
import {
  Capability,
  MAX_PARENTS_PER_STUDENT,
  can,
  type StudentDetailAdmin,
} from '@schoolcoin/types';
import {
  Button,
  ConfirmDialog,
  EmptyState,
  Panel,
  PanelHeader,
  Table,
  TBody,
  TD,
  TH,
  THead,
  TR,
  errorMessage,
  formatDateTime,
  toast,
} from '@schoolcoin/ui';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';

import { queryKeys } from '@/lib/query-keys';
import { StudentParentDialog } from './student-parent-dialog';

export function StudentFamilyPanel({ student }: { student: StudentDetailAdmin }) {
  const api = useApi();
  const queryClient = useQueryClient();
  const { user } = useSession();
  const editable = can(user?.role, Capability.MANAGE_STUDENTS);
  const [unlinkId, setUnlinkId] = useState<string | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const full = student.parents.length >= MAX_PARENTS_PER_STUDENT;

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: queryKeys.student(student.id) });
    void queryClient.invalidateQueries({ queryKey: queryKeys.studentsAll });
    void queryClient.invalidateQueries({ queryKey: queryKeys.audit({}) });
  };

  const unlink = useMutation({
    mutationFn: (parentId: string) => api.admin.unlinkParent(student.id, parentId),
    onSuccess: () => {
      toast.success('Đã gỡ liên kết phụ huynh');
      refresh();
      setUnlinkId(null);
    },
    onError: (err) => {
      toast.error(errorMessage(err));
      setUnlinkId(null);
    },
  });

  return (
    <Panel className="lg:col-span-3">
      <PanelHeader
        title="Phụ huynh"
        description={`${student.parents.length}/${MAX_PARENTS_PER_STUDENT} phụ huynh đã liên kết`}
        actions={
          <div className="flex items-center gap-2">
            {editable && full && (
              <span className="text-xs text-ink-muted">Học sinh đã đủ 2 phụ huynh</span>
            )}
            {editable && (
              <Button variant="primary" size="sm" disabled={full} onClick={() => setAddOpen(true)}>
                Thêm phụ huynh
              </Button>
            )}
          </div>
        }
      />
      <div className="px-5 py-5">
        {student.parents.length === 0 ? (
          <EmptyState
            title="Chưa có phụ huynh liên kết"
            description="Thêm tài khoản phụ huynh để gửi liên kết thiết lập mật khẩu."
          />
        ) : (
          <Table>
            <THead>
              <tr>
                <TH>Họ tên</TH>
                <TH>Email</TH>
                <TH>Điện thoại</TH>
                <TH>Liên kết ngày</TH>
                <TH align="right">Thao tác</TH>
              </tr>
            </THead>
            <TBody>
              {student.parents.map((parent) => (
                <TR key={parent.id}>
                  <TD>
                    <span className="font-medium">{parent.fullName}</span>
                  </TD>
                  <TD muted>{parent.email ?? '—'}</TD>
                  <TD muted>{parent.phone ?? '—'}</TD>
                  <TD muted className="tabular">
                    {formatDateTime(parent.linkedAt)}
                  </TD>
                  <TD align="right">
                    {editable ? (
                      <Button variant="ghost" size="sm" onClick={() => setUnlinkId(parent.id)}>
                        Gỡ liên kết
                      </Button>
                    ) : (
                      <span className="text-ink-muted">—</span>
                    )}
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>
        )}
      </div>

      <ConfirmDialog
        open={unlinkId !== null}
        onClose={() => setUnlinkId(null)}
        onConfirm={() => (unlinkId ? unlink.mutate(unlinkId) : setUnlinkId(null))}
        title="Gỡ liên kết phụ huynh"
        description="Phụ huynh sẽ không còn xem được thông tin của học sinh này."
        confirmLabel="Gỡ liên kết"
        destructive
        loading={unlink.isPending}
      />

      {addOpen && (
        <StudentParentDialog
          studentId={student.id}
          studentName={student.fullName}
          linkedParentIds={student.parents.map((parent) => parent.id)}
          onClose={() => setAddOpen(false)}
        />
      )}
    </Panel>
  );
}
