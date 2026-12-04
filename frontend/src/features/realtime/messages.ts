/** For a form whose record was deleted by somebody else while it was open. */
export const deletedWhileEditing = (
  record: 'activity' | 'booking' | 'item' | 'checklist' | 'expense',
) =>
  `This ${record} was deleted, so these changes cannot be saved. Your text is still here to copy.`;
