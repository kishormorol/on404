export interface Invoice {
  id: number;
  invoiceNumber: string;
  clientName: string;
  amountCents: number;
  status: 'draft' | 'pending' | 'paid' | 'overdue';
  dueDate: string;
}

export interface Customer {
  id: number;
  name: string;
  email: string;
  company: string;
  active: boolean;
}
