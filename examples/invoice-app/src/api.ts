import type { Customer, Invoice } from './types.ts';

export async function listInvoices(): Promise<Invoice[]> {
  const res = await fetch('/api/invoices');
  return res.json() as Promise<Invoice[]>;
}

export async function createInvoice(payload: Omit<Invoice, 'id'>): Promise<Invoice> {
  const res = await fetch('/api/invoices', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return res.json() as Promise<Invoice>;
}

export async function payInvoice(id: number): Promise<Invoice> {
  const res = await fetch(`/api/invoices/${id}/pay`, { method: 'POST' });
  return res.json() as Promise<Invoice>;
}

export async function deleteInvoice(id: number): Promise<void> {
  await fetch(`/api/invoices/${id}`, { method: 'DELETE' });
}

export async function listCustomers(): Promise<Customer[]> {
  const res = await fetch('/api/customers');
  return res.json() as Promise<Customer[]>;
}
