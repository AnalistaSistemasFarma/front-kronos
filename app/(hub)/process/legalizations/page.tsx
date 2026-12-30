import { redirect } from 'next/navigation';

/** Legalizations live in the payment requests: accounting completes them in its task. */
export default function LegalizationsPage() {
  redirect('/process/request-general/create-request');
}
