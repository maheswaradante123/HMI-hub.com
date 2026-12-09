"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { getSession } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { dbMessage } from "@/lib/docs/errors";

export type TState = { error?: string; ok?: string };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();

async function ctx() {
  const session = await getSession();
  if (!session) redirect("/login?error=akses");
  return { session, supabase: await createClient() };
}
const refresh = (id?: string) => { revalidatePath("/tagihan-supplier"); if (id) revalidatePath(`/tagihan-supplier/${id}`); };

// Simpan tagihan baru (id kosong) atau ubah tagihan yang ada.
export async function saveInvoice(id: string, _p: TState, f: FormData): Promise<TState> {
  const { session, supabase } = await ctx();
  if (id && !UUID.test(id)) return { error: "Tagihan tidak valid." };
  if (!session.can("supplier_invoice", id ? "edit" : "create")) return { error: "Anda tidak memiliki izin menyimpan tagihan supplier." };
  const amount = Number(str(f, "amount").replace(/\./g, "").replace(",", "."));
  if (!str(f, "amount") || !Number.isFinite(amount)) return { error: "Jumlah tagihan wajib diisi dengan angka Rupiah, contoh 1.937.000." };
  const payload = {
    ac: str(f, "ac"), supplier_name: str(f, "supplier_name"), supplier_code: str(f, "supplier_code"), bank: str(f, "bank"),
    account_no: str(f, "account_no"), account_name: str(f, "account_name"), invoice_no: str(f, "invoice_no"), pr_number: str(f, "pr_number"),
    invoice_date: str(f, "invoice_date"), due_date: str(f, "due_date"), amount, note: str(f, "note"),
  };
  const { data, error } = await supabase.rpc("supplier_invoice_save", { p_id: id || null, p: payload });
  if (error) return { error: dbMessage(error) };
  refresh(String(data));
  redirect(`/tagihan-supplier/${data}`);
}

export async function linkInvoice(id: string, journal: string, line: number): Promise<TState> {
  const { session, supabase } = await ctx();
  if (!UUID.test(id) || !UUID.test(journal) || !Number.isInteger(line)) return { error: "Data tidak valid." };
  if (!session.can("supplier_invoice", "edit")) return { error: "Anda tidak memiliki izin menautkan tagihan ke CPJ." };
  const { error } = await supabase.rpc("supplier_invoice_link", { p_id: id, p_journal: journal, p_line: line });
  if (error) return { error: dbMessage(error) };
  refresh(id);
  return { ok: "Tagihan tertaut ke baris CPJ." };
}

export async function unlinkInvoice(id: string): Promise<TState> {
  const { session, supabase } = await ctx();
  if (!UUID.test(id)) return { error: "Data tidak valid." };
  if (!session.can("supplier_invoice", "edit")) return { error: "Anda tidak memiliki izin melepas tautan CPJ." };
  const { error } = await supabase.rpc("supplier_invoice_unlink", { p_id: id });
  if (error) return { error: dbMessage(error) };
  refresh(id);
  return { ok: "Tautan CPJ dilepas." };
}

// Dipanggil browser setelah berkas selesai terunggah ke folder item CPJ di Google Drive.
export async function attachFile(id: string, kind: "INVOICE" | "PAYMENT", fileLink: string, folderLink: string): Promise<TState> {
  const { session, supabase } = await ctx();
  if (!UUID.test(id) || (kind !== "INVOICE" && kind !== "PAYMENT")) return { error: "Data tidak valid." };
  if (!session.can("supplier_invoice", "edit") && !(kind === "INVOICE" && session.can("supplier_invoice", "create"))) return { error: "Anda tidak memiliki izin mengunggah berkas tagihan ini." };
  const { error } = await supabase.rpc("supplier_invoice_attach", { p_id: id, p_kind: kind, p_file: fileLink, p_folder: folderLink });
  if (error) return { error: dbMessage(error) };
  refresh(id);
  return { ok: kind === "PAYMENT" ? "Bukti pembayaran tersimpan. Tagihan lunas dan Bukti CPJ terisi." : "Invoice tersimpan." };
}

export async function reopenInvoice(id: string): Promise<TState> {
  const { session, supabase } = await ctx();
  if (!UUID.test(id)) return { error: "Data tidak valid." };
  if (!session.can("supplier_invoice", "edit")) return { error: "Anda tidak memiliki izin mengubah status tagihan." };
  const { error } = await supabase.rpc("supplier_invoice_reopen", { p_id: id });
  if (error) return { error: dbMessage(error) };
  refresh(id);
  return { ok: "Tagihan kembali berstatus belum dibayar." };
}

export async function deleteInvoice(id: string): Promise<TState> {
  const { session, supabase } = await ctx();
  if (!UUID.test(id)) return { error: "Data tidak valid." };
  if (!session.can("supplier_invoice", "delete")) return { error: "Anda tidak memiliki izin menghapus tagihan supplier." };
  const { error } = await supabase.rpc("supplier_invoice_delete", { p_id: id });
  if (error) return { error: dbMessage(error) };
  refresh();
  redirect("/tagihan-supplier");
}
