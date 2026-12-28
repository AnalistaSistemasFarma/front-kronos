import { redirect } from 'next/navigation';

/** Legalizations start in the payment request form; the permission of this module turns the invoice reader on there. */
export default function LegalizationsPage() {
  redirect('/process/request-general/create-request');
}
