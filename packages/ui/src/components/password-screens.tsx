'use client';

import { isApiError, type DemoPasswordLink } from '@schoolcoin/api-client';
import { useApi, useSession } from '@schoolcoin/api-client/react';
import { RULES } from '@schoolcoin/types';
import { CheckCircle2 } from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useState, type FormEvent, type ReactNode } from 'react';

import { DEMO_TOOLS } from '../lib/env';
import { errorMessage } from '../lib/errors';
import { AuthLayout } from './auth';
import { Button } from './button';
import { Field, Input } from './form';
import { RedirectIfSignedIn } from './guard';
import { LinkButton } from './link-button';
import { LoadingBlock, Notice } from './surface';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PASSWORD_MIN = 8;
const PASSWORD_MAX = 128;

function BackToLogin({ href }: { href: string }) {
  return (
    <Link href={href} className="text-ink-muted hover:text-ink-fg">
      Về đăng nhập
    </Link>
  );
}

function Done({ children, action }: { children: ReactNode; action: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-3 text-center">
      <span className="flex size-12 items-center justify-center rounded-full border border-success/25 bg-success-tint text-success">
        <CheckCircle2 className="size-6" aria-hidden />
      </span>
      <p className="text-sm leading-relaxed text-ink-fg">{children}</p>
      <div className="mt-2 w-full">{action}</div>
    </div>
  );
}

/**
 * "Forgot password" (FR-AUTH-03): asks for the account email and confirms without revealing
 * whether the account exists. The API emails a link to this app's `/reset-password` page.
 */
export function ForgotPasswordScreen({
  product,
  app,
  placeholder,
  loginHref = '/login',
  resetHref = '/reset-password',
}: {
  product: string;
  /** Which app this is: the demo inbox only offers links meant for this app. */
  app: DemoPasswordLink['app'];
  placeholder?: string;
  loginHref?: string;
  resetHref?: string;
}) {
  return (
    <RedirectIfSignedIn>
      <ForgotPasswordForm
        product={product}
        app={app}
        placeholder={placeholder}
        loginHref={loginHref}
        resetHref={resetHref}
      />
    </RedirectIfSignedIn>
  );
}

function ForgotPasswordForm({
  product,
  app,
  placeholder,
  loginHref,
  resetHref,
}: {
  product: string;
  app: DemoPasswordLink['app'];
  placeholder?: string;
  loginHref: string;
  resetHref: string;
}) {
  const api = useApi();
  const [email, setEmail] = useState('');
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [demoLink, setDemoLink] = useState<DemoPasswordLink | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const address = email.trim();
    if (!EMAIL_PATTERN.test(address)) {
      setFieldError('Nhập email hợp lệ');
      return;
    }
    setFieldError(null);
    setFormError(null);
    setSubmitting(true);
    try {
      await api.auth.forgotPassword({ email: address });
      // No real inbox in the demo: read the link back so the flow can be walked end to end.
      const link = DEMO_TOOLS ? await api.dev.passwordLink(address).catch(() => null) : null;
      setDemoLink(link && link.app === app ? link : null);
      setSentTo(address);
    } catch (err) {
      setFormError(errorMessage(err));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <AuthLayout
      product={product}
      title="Quên mật khẩu"
      description="Chúng tôi sẽ gửi liên kết đặt lại mật khẩu qua email."
      footer={<BackToLogin href={loginHref} />}
      aside={
        sentTo && demoLink ? (
          <div className="workbook-panel-muted flex flex-col gap-3 p-4">
            <p className="text-[0.8125rem] text-ink-muted">
              Bản demo không gửi email thật. Đây là liên kết hệ thống sẽ gửi tới{' '}
              <span className="font-mono text-ink-fg">{sentTo}</span>.
            </p>
            <LinkButton
              href={`${resetHref}?token=${encodeURIComponent(demoLink.token)}`}
              variant="secondary"
              fullWidth
            >
              Mở liên kết trong email (demo)
            </LinkButton>
          </div>
        ) : undefined
      }
    >
      {sentTo ? (
        <Done
          action={
            <Button
              variant="secondary"
              fullWidth
              onClick={() => {
                setSentTo(null);
                setDemoLink(null);
                setEmail('');
              }}
            >
              Gửi tới email khác
            </Button>
          }
        >
          Nếu email này có tài khoản, bạn sẽ nhận được liên kết đặt lại mật khẩu trong vài phút.
          Liên kết có hiệu lực {RULES.PASSWORD_RESET_MINUTES} phút và chỉ dùng được một lần.
        </Done>
      ) : (
        <form onSubmit={(event) => void submit(event)} className="flex flex-col gap-4" noValidate>
          {formError && <Notice tone="danger">{formError}</Notice>}
          <Field label="Email" error={fieldError ?? undefined}>
            {(props) => (
              <Input
                {...props}
                type="email"
                autoComplete="email"
                autoCapitalize="none"
                placeholder={placeholder}
                value={email}
                onChange={(event) => {
                  setEmail(event.target.value);
                  setFieldError(null);
                }}
              />
            )}
          </Field>
          <Button type="submit" variant="primary" size="lg" fullWidth loading={submitting}>
            Gửi liên kết đặt lại
          </Button>
        </form>
      )}
    </AuthLayout>
  );
}

/**
 * The page behind the emailed link. The same link type serves a parent's first-time password
 * setup (FR-AUTH-02, FR-FAM-01) and forgotten-password recovery (FR-AUTH-03): the token is
 * single-use, so a used or expired link offers a way to request a new one.
 */
export function ResetPasswordScreen({
  product,
  title = 'Đặt lại mật khẩu',
  description = 'Nhập mật khẩu mới cho tài khoản của bạn.',
  loginHref = '/login',
  forgotHref = '/forgot-password',
}: {
  product: string;
  title?: string;
  description?: string;
  loginHref?: string;
  forgotHref?: string;
}) {
  return (
    <AuthLayout
      product={product}
      title={title}
      description={description}
      footer={<BackToLogin href={loginHref} />}
    >
      {/* useSearchParams needs a Suspense boundary in a statically rendered page. */}
      <Suspense fallback={<LoadingBlock className="min-h-40" />}>
        <ResetPasswordForm loginHref={loginHref} forgotHref={forgotHref} />
      </Suspense>
    </AuthLayout>
  );
}

function ResetPasswordForm({ loginHref, forgotHref }: { loginHref: string; forgotHref: string }) {
  const api = useApi();
  const session = useSession();
  const token = useSearchParams().get('token')?.trim() ?? '';
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [errors, setErrors] = useState<{ password?: string; confirm?: string }>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [linkDead, setLinkDead] = useState(false);
  const [done, setDone] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const next = {
      password:
        password.length < PASSWORD_MIN
          ? `Mật khẩu tối thiểu ${PASSWORD_MIN} ký tự`
          : password.length > PASSWORD_MAX
            ? 'Mật khẩu quá dài'
            : undefined,
      confirm: !confirm
        ? 'Nhập lại mật khẩu mới'
        : confirm !== password
          ? 'Hai mật khẩu không khớp'
          : undefined,
    };
    setErrors(next);
    if (next.password || next.confirm) return;
    setFormError(null);
    setSubmitting(true);
    try {
      await api.auth.resetPassword({ token, password });
      // The reset ends every session of the account, including one open in this browser.
      if (session.status === 'authenticated') await session.signOut();
      setDone(true);
    } catch (err) {
      if (isApiError(err, 'RESET_TOKEN_INVALID')) setLinkDead(true);
      else setFormError(errorMessage(err));
    } finally {
      setSubmitting(false);
    }
  }

  if (!token || linkDead) {
    return (
      <div className="flex flex-col gap-4">
        <Notice tone="warning">
          {token
            ? 'Liên kết này đã hết hạn hoặc đã được sử dụng. Hãy yêu cầu một liên kết mới.'
            : 'Liên kết đặt lại mật khẩu không hợp lệ hoặc bị thiếu mã xác nhận.'}
        </Notice>
        <LinkButton href={forgotHref} variant="primary" size="lg" fullWidth>
          Yêu cầu liên kết mới
        </LinkButton>
      </div>
    );
  }

  if (done) {
    return (
      <Done
        action={
          <LinkButton href={loginHref} variant="primary" size="lg" fullWidth>
            Đăng nhập
          </LinkButton>
        }
      >
        Mật khẩu đã được cập nhật. Bạn có thể đăng nhập bằng mật khẩu mới.
      </Done>
    );
  }

  return (
    <form onSubmit={(event) => void submit(event)} className="flex flex-col gap-4" noValidate>
      {formError && <Notice tone="danger">{formError}</Notice>}
      <Field label="Mật khẩu mới" hint={`Tối thiểu ${PASSWORD_MIN} ký tự`} error={errors.password}>
        {(props) => (
          <Input
            {...props}
            type="password"
            autoComplete="new-password"
            maxLength={PASSWORD_MAX}
            value={password}
            onChange={(event) => {
              setPassword(event.target.value);
              setErrors((current) => ({ ...current, password: undefined }));
            }}
          />
        )}
      </Field>
      <Field label="Nhập lại mật khẩu mới" error={errors.confirm}>
        {(props) => (
          <Input
            {...props}
            type="password"
            autoComplete="new-password"
            maxLength={PASSWORD_MAX}
            value={confirm}
            onChange={(event) => {
              setConfirm(event.target.value);
              setErrors((current) => ({ ...current, confirm: undefined }));
            }}
          />
        )}
      </Field>
      <Button type="submit" variant="primary" size="lg" fullWidth loading={submitting}>
        Cập nhật mật khẩu
      </Button>
    </form>
  );
}
