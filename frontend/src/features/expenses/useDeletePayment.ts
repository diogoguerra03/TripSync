import { useRef } from 'react';

import type { SettlementDto } from '@/api/finance';
import { useAlert, useToast } from '@/components/feedback';

import {
  describeFinanceError,
  isHttp,
  PAYMENT_DELETE_FORBIDDEN_MESSAGE,
  PAYMENT_DELETE_DESCRIPTION,
  PAYMENT_DELETE_TITLE,
  PAYMENT_DELETE_UNKNOWN_MESSAGE,
  PAYMENT_DELETED_MESSAGE,
  PAYMENT_NOT_DELETED_MESSAGE,
} from './messages';
import { useFinanceWrites, type DeleteOutcome } from './useFinanceWrites';

/** Deleting a payment record, with its question and what to say afterwards. */
export function useDeletePayment(tripId: string) {
  const writes = useFinanceWrites(tripId);
  const { confirm } = useAlert();
  const toast = useToast();
  const asking = useRef(false);

  async function remove(payment: SettlementDto): Promise<DeleteOutcome | { kind: 'kept' }> {
    if (asking.current) return { kind: 'kept' };
    asking.current = true;
    let confirmed = false;
    try {
      confirmed = await confirm({
        variant: 'danger',
        title: PAYMENT_DELETE_TITLE,
        description: PAYMENT_DELETE_DESCRIPTION,
        confirmLabel: 'Delete payment',
        cancelLabel: 'Keep payment',
        defaultFocus: 'cancel',
      });
    } finally {
      asking.current = false;
    }
    if (!confirmed) return { kind: 'kept' };
    const outcome = await writes.removePayment(payment.id);
    if (outcome.kind === 'deleted') {
      toast.success(PAYMENT_DELETED_MESSAGE, { id: `payment-deleted:${payment.id}` });
    }
    return outcome;
  }

  return { remove, running: writes.running };
}

export const deletePaymentProblem = (outcome: DeleteOutcome | { kind: 'kept' }): string | null =>
  outcome.kind === 'unknown'
    ? PAYMENT_DELETE_UNKNOWN_MESSAGE
    : outcome.kind === 'present'
      ? PAYMENT_NOT_DELETED_MESSAGE
      : outcome.kind === 'failed'
        ? isHttp(outcome.error, 403)
          ? PAYMENT_DELETE_FORBIDDEN_MESSAGE
          : describeFinanceError(outcome.error)
        : null;
