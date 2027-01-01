import { useEffect, useRef } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm, type SubmitHandler } from 'react-hook-form';
import { z } from 'zod';
import { RefreshCw, Save } from 'lucide-react';
import { Button } from '@client/src/components/ui/button';
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@client/src/components/ui/form';
import { Input } from '@client/src/components/ui/input';
import { Textarea } from '@client/src/components/ui/textarea';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@client/src/components/ui/select';
import {
  FOLLOWUP_STATUSES,
  type HistoryFollowup,
  type SaveHistoryFollowupRequest,
} from '@shared/history.interface';

const schema = z.object({
  status: z.enum(FOLLOWUP_STATUSES),
  note: z.string().max(1200, '备注不超过 1200 字'),
  owner: z.string().max(60, '负责人不超过 60 字'),
});

type Values = z.input<typeof schema>;

const defaults = (followup: HistoryFollowup | null): Values => ({
  status: followup ? followup.status : '继续观察',
  note: followup ? followup.note : '',
  owner: followup ? followup.owner : '',
});

const sameValues = (left: Values, right: Values): boolean =>
  left.status === right.status &&
  left.note === right.note &&
  left.owner === right.owner;

export interface HistoryFollowupFormProps {
  productId: string;
  productName: string;
  followup: HistoryFollowup | null;
  loading: boolean;
  error: string;
  saving: boolean;
  saveError: string;
  notice: string;
  onSave: (request: SaveHistoryFollowupRequest) => void;
  onRetry: () => void;
}

export default function HistoryFollowupForm({
  productId,
  productName,
  followup,
  loading,
  error,
  saving,
  saveError,
  notice,
  onSave,
  onRetry,
}: HistoryFollowupFormProps) {
  const form = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: defaults(followup),
  });
  const followupKey = followup
    ? `${followup.followupId}|${followup.updatedAt ?? ''}`
    : 'none';
  const lastKey = useRef(followupKey);

  useEffect(() => {
    if (lastKey.current === followupKey) return;
    lastKey.current = followupKey;
    const next = defaults(followup);
    // A metric switch or a background refetch must never overwrite the draft
    // the operator is still editing.
    if (form.formState.isDirty && !sameValues(form.getValues(), next)) return;
    form.reset(next);
  }, [followupKey, followup, form]);

  const submit: SubmitHandler<Values> = (data) => {
    const request: SaveHistoryFollowupRequest = {
      productId,
      productName,
      status: data.status,
      note: data.note.trim(),
      owner: data.owner.trim(),
    };
    onSave(request);
  };

  return (
    <Form {...form}>
      <form
        noValidate
        onSubmit={form.handleSubmit(submit)}
        className="history-followup-form"
      >
        <div className="history-followup-row">
          <FormField
            control={form.control}
            name="status"
            render={({ field }) => (
              <FormItem className="history-followup-status">
                <FormLabel>跟进状态</FormLabel>
                <Select value={field.value} onValueChange={field.onChange}>
                  <FormControl>
                    <SelectTrigger
                      aria-label="跟进状态"
                      onBlur={field.onBlur}
                      ref={field.ref}
                    >
                      <SelectValue placeholder="选择跟进状态" />
                    </SelectTrigger>
                  </FormControl>
                  <SelectContent>
                    {FOLLOWUP_STATUSES.map((status) => (
                      <SelectItem key={status} value={status}>
                        {status}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <FormMessage />
              </FormItem>
            )}
          />
          <FormField
            control={form.control}
            name="owner"
            render={({ field }) => (
              <FormItem className="history-followup-owner">
                <FormLabel>负责人</FormLabel>
                <FormControl>
                  <Input maxLength={60} {...field} />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
        </div>
        <FormField
          control={form.control}
          name="note"
          render={({ field }) => (
            <FormItem>
              <FormLabel>跟进备注</FormLabel>
              <FormControl>
                <Textarea
                  rows={3}
                  maxLength={1200}
                  {...field}
                />
              </FormControl>
              <FormMessage />
            </FormItem>
          )}
        />
        <div className="history-followup-actions">
          <Button type="submit" size="sm" disabled={saving || loading}>
            <Save aria-hidden="true" />
            {saving ? '保存中' : '保存人工跟进'}
          </Button>
          <span className="history-hint">
            上次保存：{followup?.updatedAt || '尚无人工记录'}
          </span>
          {error && (
            <Button type="button" size="sm" variant="outline" onClick={onRetry}>
              <RefreshCw aria-hidden="true" />
              重试读取
            </Button>
          )}
        </div>
        {error && (
          <p className="history-range-issue" role="alert">
            人工跟进读取失败：{error}
          </p>
        )}
        {saveError && (
          <p className="history-range-issue" role="alert">
            人工跟进保存失败：{saveError}
          </p>
        )}
        {notice && (
          <p className="history-hint" role="status" aria-live="polite">
            {notice}
          </p>
        )}
      </form>
    </Form>
  );
}
