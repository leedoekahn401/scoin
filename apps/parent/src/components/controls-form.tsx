'use client';

import { useApi } from '@schoolcoin/api-client/react';
import { DAILY_LIMIT_MAX, DAILY_LIMIT_MIN, type ChildDetail } from '@schoolcoin/types';
import {
  Button,
  Field,
  Input,
  Notice,
  Panel,
  PanelHeader,
  Switch,
  errorMessage,
  formatNumber,
  toast,
} from '@schoolcoin/ui';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';

import { queryKeys } from '@/lib/query-keys';

export function ControlsForm({ child }: { child: ChildDetail }) {
  const api = useApi();
  const queryClient = useQueryClient();
  // The server values the form was last synced to. Both linked parents share these settings
  // (FR-CTL-03), so they can change under us when the child query refetches.
  const [base, setBase] = useState({
    daily: child.dailyLimitCredits,
    low: child.lowBalanceThreshold,
  });
  const [dailyOn, setDailyOn] = useState(base.daily !== null);
  const [dailyValue, setDailyValue] = useState(String(base.daily ?? 100));
  const [lowOn, setLowOn] = useState(base.low !== null);
  const [lowValue, setLowValue] = useState(String(base.low ?? 20));
  const [changedElsewhere, setChangedElsewhere] = useState(false);

  const dailyNumber = Number(dailyValue);
  const lowNumber = Number(lowValue);
  const nextDaily = dailyOn ? dailyNumber : null;
  const nextLow = lowOn ? lowNumber : null;
  const dailyDirty = nextDaily !== base.daily;
  const lowDirty = nextLow !== base.low;

  // Fresh server values: take them into every field the parent hasn't edited, and keep the
  // parent's own edits. Adjusting state during render avoids a stale frame from an effect.
  if (child.dailyLimitCredits !== base.daily || child.lowBalanceThreshold !== base.low) {
    setBase({ daily: child.dailyLimitCredits, low: child.lowBalanceThreshold });
    if (dailyDirty) {
      if (child.dailyLimitCredits !== base.daily) setChangedElsewhere(true);
    } else {
      setDailyOn(child.dailyLimitCredits !== null);
      setDailyValue(String(child.dailyLimitCredits ?? 100));
    }
    if (lowDirty) {
      if (child.lowBalanceThreshold !== base.low) setChangedElsewhere(true);
    } else {
      setLowOn(child.lowBalanceThreshold !== null);
      setLowValue(String(child.lowBalanceThreshold ?? 20));
    }
  }
  const dailyError =
    dailyOn &&
    (!Number.isInteger(dailyNumber) ||
      dailyNumber < DAILY_LIMIT_MIN ||
      dailyNumber > DAILY_LIMIT_MAX)
      ? `Nhập số xu từ ${formatNumber(DAILY_LIMIT_MIN)} đến ${formatNumber(DAILY_LIMIT_MAX)}.`
      : undefined;
  const lowError =
    lowOn && (!Number.isInteger(lowNumber) || lowNumber < 1 || lowNumber > 10_000)
      ? 'Nhập mức cảnh báo từ 1 đến 10.000 xu.'
      : undefined;

  function discardEdits() {
    setDailyOn(base.daily !== null);
    setDailyValue(String(base.daily ?? 100));
    setLowOn(base.low !== null);
    setLowValue(String(base.low ?? 20));
    setChangedElsewhere(false);
  }

  const save = useMutation({
    // Send only what this parent changed, so a setting the other parent just saved is not
    // overwritten with the stale value still shown here (an omitted field is left as it is).
    mutationFn: () =>
      api.parent.updateControls(child.studentId, {
        ...(dailyDirty ? { dailyLimitCredits: nextDaily } : {}),
        ...(lowDirty ? { lowBalanceThreshold: nextLow } : {}),
      }),
    onSuccess: () => {
      toast.success('Đã lưu thiết lập');
      setChangedElsewhere(false);
      void queryClient.invalidateQueries({ queryKey: queryKeys.child(child.studentId) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.children });
    },
    onError: (err) => toast.error(errorMessage(err)),
  });

  return (
    <Panel>
      <PanelHeader
        title="Hạn mức & cảnh báo"
        description={
          child.coParents.length > 0
            ? `Cùng quản lý với ${child.coParents.map((parent) => parent.fullName).join(', ')}`
            : undefined
        }
      />
      <form
        className="flex flex-col gap-5 px-5 py-5"
        onSubmit={(event) => {
          event.preventDefault();
          if (!dailyError && !lowError) save.mutate();
        }}
      >
        {changedElsewhere && (
          <Notice
            tone="warning"
            action={
              <Button size="sm" variant="secondary" onClick={discardEdits}>
                Xem thiết lập mới
              </Button>
            }
          >
            Phụ huynh còn lại vừa đổi thiết lập này. Nếu bạn lưu, thay đổi của bạn sẽ thay thế thiết
            lập đó.
          </Notice>
        )}

        <Field
          label="Giới hạn chi tiêu mỗi ngày"
          hint="Áp dụng từ lần mua tiếp theo, chung cho cả hai phụ huynh"
          error={dailyError}
        >
          {({ id, ...props }) => (
            <div className="flex items-center gap-2">
              <Switch
                checked={dailyOn}
                onChange={setDailyOn}
                label="Bật giới hạn chi tiêu mỗi ngày"
              />
              <div className="min-w-0 flex-1">
                <Input
                  {...props}
                  id={id}
                  type="number"
                  inputMode="numeric"
                  min={DAILY_LIMIT_MIN}
                  max={DAILY_LIMIT_MAX}
                  suffix="xu"
                  value={dailyValue}
                  disabled={!dailyOn}
                  onChange={(event) => setDailyValue(event.target.value)}
                />
              </div>
            </div>
          )}
        </Field>

        <Field
          label="Cảnh báo khi số dư dưới"
          hint="Bạn sẽ nhận một thông báo khi số dư xuống dưới mức này"
          error={lowError}
        >
          {({ id, ...props }) => (
            <div className="flex items-center gap-2">
              <Switch checked={lowOn} onChange={setLowOn} label="Bật cảnh báo số dư thấp" />
              <div className="min-w-0 flex-1">
                <Input
                  {...props}
                  id={id}
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={10_000}
                  suffix="xu"
                  value={lowValue}
                  disabled={!lowOn}
                  onChange={(event) => setLowValue(event.target.value)}
                />
              </div>
            </div>
          )}
        </Field>

        <Button
          type="submit"
          variant="primary"
          size="lg"
          fullWidth
          loading={save.isPending}
          disabled={Boolean(dailyError || lowError) || (!dailyDirty && !lowDirty)}
        >
          Lưu thiết lập
        </Button>
      </form>
    </Panel>
  );
}
