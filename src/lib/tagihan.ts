// Tagihan Supplier: tipe data dan label bersama server dan browser.
export type Invoice = {
  id: string; legacy_no: number | null; ac: string; supplier_name: string; supplier_code: string | null; bank: string | null;
  account_no: string | null; account_name: string | null; invoice_no: string | null; pr_number: string | null;
  invoice_date: string | null; amount: number; due_date: string | null; status: "UNPAID" | "PAID"; paid_at: string | null;
  aop_ref: string | null; inv_ref: string | null; note: string | null; cpj_journal_id: string | null; cpj_line_no: number | null;
  invoice_link: string | null; pay_proof_link: string | null;
};
export type Candidate = {
  journal_id: string; doc_number: string; journal_date: string; journal_status: string; line_no: number;
  description: string; amount: number; proof: string | null; via: "PR" | "NOMINAL"; taken: number;
};
export const AC_OPTIONS = ["OPR", "RT", "MKT", "TOKO"] as const;
export const STATUS_LABEL = { UNPAID: "Belum dibayar", PAID: "Lunas" } as const;
export const isOverdue = (i: Pick<Invoice, "status" | "due_date">, today: string) => i.status === "UNPAID" && !!i.due_date && i.due_date < today;
