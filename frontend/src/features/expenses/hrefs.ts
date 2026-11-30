/**
 * Expenses are a section of the trip's page (`?section=expenses`); `tab=balances` shows the
 * balances instead of the list (`view` is the itinerary's own).
 */
export type ExpensesTab = 'expenses' | 'balances';

export const parseTab = (value: string | string[] | undefined): ExpensesTab =>
  (Array.isArray(value) ? value[0] : value) === 'balances' ? 'balances' : 'expenses';

const trip = (tripId: string) => `/trips/${encodeURIComponent(tripId)}` as const;

export const expensesHref = (tripId: string, tab: ExpensesTab = 'expenses') =>
  `${trip(tripId)}?section=expenses${tab === 'balances' ? '&tab=balances' : ''}` as const;
export const newExpenseHref = (tripId: string) => `${trip(tripId)}/expenses/new` as const;
export const expenseHref = (tripId: string, expenseId: string) =>
  `${trip(tripId)}/expenses/${encodeURIComponent(expenseId)}` as const;
export const editExpenseHref = (tripId: string, expenseId: string) =>
  `${trip(tripId)}/expenses/edit/${encodeURIComponent(expenseId)}` as const;
/** Naming both people prefills the form with what is suggested between them. */
export const newPaymentHref = (tripId: string, from?: string, to?: string) =>
  from && to
    ? (`${trip(tripId)}/payments/new?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}` as const)
    : (`${trip(tripId)}/payments/new` as const);
export const paymentHref = (tripId: string, settlementId: string) =>
  `${trip(tripId)}/payments/${encodeURIComponent(settlementId)}` as const;
export const currencyHref = (tripId: string) => `${trip(tripId)}/currency` as const;
