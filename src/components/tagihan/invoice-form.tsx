"use client";

import Link from "next/link";
import { useActionState } from "react";
import { saveInvoice, type TState } from "@/app/(app)/tagihan-supplier/actions";
import { Field, fieldCls } from "@/components/qurban/qform";
import { AC_OPTIONS, type Invoice } from "@/lib/tagihan";

const nf = (n: number | null | undefined) => (n === null || n === undefined ? "" : String(Math.round(n)));

export function InvoiceForm({ invoice, cancelHref }: { invoice?: Invoice; cancelHref: string }) {
  const [state, run, pending] = useActionState<TState, FormData>(saveInvoice.bind(null, invoice?.id ?? ""), {});
  const v = (k: keyof Invoice) => (invoice?.[k] as string | null | undefined) ?? "";
  const locked = invoice?.status === "PAID" && !!invoice.cpj_journal_id;
  return (
    <form action={run} className="max-w-4xl space-y-5" noValidate>
      <div className="grid gap-5 sm:grid-cols-3">
        <Field id="ac" label="A/C">
          <select id="ac" name="ac" defaultValue={v("ac") || "OPR"} className={fieldCls}>{AC_OPTIONS.map((a) => <option key={a} value={a}>{a}</option>)}</select>
        </Field>
        <div className="sm:col-span-2"><Field id="supplier_name" label="Nama supplier"><input id="supplier_name" name="supplier_name" defaultValue={v("supplier_name")} className={fieldCls} autoComplete="off" /></Field></div>
        <Field id="supplier_code" label="Kode supplier" hint="Nama singkat, mis. pucuk, rumput."><input id="supplier_code" name="supplier_code" defaultValue={v("supplier_code")} className={fieldCls} autoComplete="off" /></Field>
        <Field id="bank" label="Bank"><input id="bank" name="bank" defaultValue={v("bank")} className={fieldCls} autoComplete="off" /></Field>
        <Field id="account_no" label="Nomor rekening"><input id="account_no" name="account_no" inputMode="numeric" defaultValue={v("account_no")} className={fieldCls} autoComplete="off" /></Field>
        <div className="sm:col-span-3"><Field id="account_name" label="Nama pemilik rekening"><input id="account_name" name="account_name" defaultValue={v("account_name")} className={fieldCls} autoComplete="off" /></Field></div>
      </div>
      <div className="grid gap-5 sm:grid-cols-3">
        <Field id="invoice_no" label="Nomor invoice"><input id="invoice_no" name="invoice_no" defaultValue={v("invoice_no")} className={fieldCls} autoComplete="off" /></Field>
        <Field id="pr_number" label="Nomor PR" hint="Bentuk PR-002-X-26. Dipakai untuk mencari baris CPJ secara otomatis."><input id="pr_number" name="pr_number" defaultValue={v("pr_number")} className={fieldCls} autoComplete="off" placeholder="PR-002-X-26" /></Field>
        <Field id="amount" label="Jumlah (Rp)" hint={locked ? "Terkunci: sudah lunas dan tertaut ke CPJ." : undefined}><input id="amount" name="amount" inputMode="numeric" defaultValue={nf(invoice?.amount)} readOnly={locked} className={fieldCls} placeholder="1937000" /></Field>
        <Field id="invoice_date" label="Tanggal invoice"><input id="invoice_date" name="invoice_date" type="date" defaultValue={v("invoice_date")} className={fieldCls} /></Field>
        <Field id="due_date" label="Jatuh tempo"><input id="due_date" name="due_date" type="date" defaultValue={v("due_date")} className={fieldCls} /></Field>
      </div>
      <Field id="note" label="Catatan"><textarea id="note" name="note" defaultValue={v("note")} rows={2} className={fieldCls} /></Field>
      {state.error && <p role="alert" className="rounded-md bg-danger-bg px-4 py-3 text-danger">{state.error}</p>}
      <div className="flex gap-3">
        <button type="submit" disabled={pending} className="rounded-md bg-brand px-8 py-3 text-lg font-semibold text-white hover:bg-brand-dark disabled:opacity-60">{pending ? "Menyimpan..." : "Simpan tagihan"}</button>
        <Link href={cancelHref} className="rounded-md border-2 border-line px-8 py-3 text-lg font-semibold hover:bg-background">Batal</Link>
      </div>
    </form>
  );
}
