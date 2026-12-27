import { CreditStatus } from '../../../shared/credit';

export function CreditBadge({ status }: { status: CreditStatus }) {
  if (status === 'exceeded') return <span className="badge bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300">Over credit limit</span>;
  if (status === 'near') return <span className="badge bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300">Near credit limit</span>;
  return null;
}
