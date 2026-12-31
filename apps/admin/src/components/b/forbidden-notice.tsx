'use client';

import { Notice, PageHeader } from '@schoolcoin/ui';

/** FR-AUTH-04: what a page outside the role's menu shows instead of its data. */
export function ForbiddenNotice({ title, description }: { title: string; description?: string }) {
  return (
    <>
      <PageHeader title={title} description={description} />
      <Notice tone="danger">Bạn không có quyền truy cập trang này.</Notice>
    </>
  );
}
