'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { useApi } from '@schoolcoin/api-client/react';
import {
  AuthLayout,
  Button,
  Field,
  Input,
  LinkButton,
  LoadingBlock,
  Notice,
  errorMessage,
} from '@schoolcoin/ui';
import { CheckCircle2 } from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { z } from 'zod';

const schema = z
  .object({
    password: z.string().min(8, 'Mật khẩu tối thiểu 8 ký tự').max(128, 'Mật khẩu quá dài'),
    confirm: z.string().min(1, 'Nhập lại mật khẩu mới'),
  })
  .refine((values) => values.password === values.confirm, {
    path: ['confirm'],
    message: 'Hai mật khẩu không khớp',
  });

type FormValues = z.infer<typeof schema>;

export default function ResetPasswordPage() {
  return (
    <AuthLayout
      product="Quản trị"
      title="Đặt lại mật khẩu"
      description="Nhập mật khẩu mới cho tài khoản quản trị của bạn."
      footer={
        <Link href="/login" className="text-ink-muted hover:text-ink-fg">
          Về đăng nhập
        </Link>
      }
    >
      <Suspense fallback={<LoadingBlock className="min-h-40" />}>
        <ResetPasswordForm />
      </Suspense>
    </AuthLayout>
  );
}

function ResetPasswordForm() {
  const api = useApi();
  const searchParams = useSearchParams();
  const token = searchParams.get('token')?.trim() ?? '';
  const [formError, setFormError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  const {
    control,
    handleSubmit,
    formState: { isSubmitting },
  } = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: { password: '', confirm: '' },
  });

  async function onSubmit(values: FormValues) {
    setFormError(null);
    try {
      await api.auth.resetPassword({ token, password: values.password });
      setDone(true);
    } catch (err) {
      setFormError(errorMessage(err));
    }
  }

  if (!token) {
    return (
      <div className="flex flex-col gap-4">
        <Notice tone="warning">
          Liên kết đặt lại mật khẩu không hợp lệ hoặc bị thiếu mã xác nhận.
        </Notice>
        <LinkButton href="/forgot-password" variant="secondary" fullWidth>
          Yêu cầu liên kết mới
        </LinkButton>
      </div>
    );
  }

  if (done) {
    return (
      <div className="flex flex-col items-center gap-3 text-center">
        <span className="flex size-12 items-center justify-center rounded-full border border-success/25 bg-success-tint text-success">
          <CheckCircle2 className="size-6" aria-hidden />
        </span>
        <p className="text-sm leading-relaxed text-ink-fg">
          Mật khẩu đã được cập nhật. Bạn có thể đăng nhập lại bằng mật khẩu mới.
        </p>
        <LinkButton href="/login" variant="primary" size="lg" fullWidth className="mt-2">
          Đăng nhập
        </LinkButton>
      </div>
    );
  }

  return (
    <form
      onSubmit={handleSubmit((values) => void onSubmit(values))}
      className="flex flex-col gap-4"
      noValidate
    >
      {formError && <Notice tone="danger">{formError}</Notice>}
      <Controller
        control={control}
        name="password"
        render={({ field, fieldState }) => (
          <Field label="Mật khẩu mới" hint="Tối thiểu 8 ký tự" error={fieldState.error?.message}>
            {(props) => (
              <Input
                {...props}
                {...field}
                type="password"
                autoComplete="new-password"
                maxLength={128}
              />
            )}
          </Field>
        )}
      />
      <Controller
        control={control}
        name="confirm"
        render={({ field, fieldState }) => (
          <Field label="Nhập lại mật khẩu mới" error={fieldState.error?.message}>
            {(props) => (
              <Input
                {...props}
                {...field}
                type="password"
                autoComplete="new-password"
                maxLength={128}
              />
            )}
          </Field>
        )}
      />
      <Button type="submit" variant="primary" size="lg" fullWidth loading={isSubmitting}>
        Cập nhật mật khẩu
      </Button>
    </form>
  );
}
