/**
 * Expenses are a section of the trip's page (`?section=expenses`); `tab=balances` and
 * `tab=statistics` show those instead of the list (`view` is the itinerary's own).
 */
export type ExpensesTab = 'expenses' | 'balances' | 'statistics';

export const parseTab = (value: string | string[] | undefined): ExpensesTab => {
  const tab = Array.isArray(value) ? value[0] : value;
  return tab === 'balances' || tab === 'statistics' ? tab : 'expenses';
};

const trip = (tripId: string) => `/trips/${encodeURIComponent(tripId)}` as const;

export const expensesHref = (tripId: string, tab: ExpensesTab = 'expenses') =>
  `${trip(tripId)}?section=expenses${tab === 'expenses' ? '' : (`&tab=${tab}` as const)}` as const;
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
export const budgetHref = (tripId: string) => `${trip(tripId)}/budget` as const;
