const colors = [
  'bg-[#C2410C]',
  'bg-[#1D4ED8]',
  'bg-[#0F766E]',
  'bg-[#7E22CE]',
  'bg-[#B45309]',
  'bg-[#BE185D]',
] as const;

/** The dot that marks one account's mail wherever several are merged; steady per mailbox. */
export function accountColor(mailboxId: number): string {
  return colors[mailboxId % colors.length];
}
