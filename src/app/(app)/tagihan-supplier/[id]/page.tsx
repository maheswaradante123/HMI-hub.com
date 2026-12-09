import Link from "next/link";
import { notFound } from "next/navigation";
import { requireSession } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { Forbidden } from "@/components/forbidden";
import { Card, Dl } from "@/components/qurban/ui";
import { InvoiceActions } from "@/components/tagihan/invoice-actions";
import { rp, tgl, todayIso } from "@/lib/qurban/format";
import { isOverdue, type Candidate, type Invoice } from "@/lib/tagihan";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const Open = ({ href, children }: { href: string | null; children: React.ReactNode }) =>
  href ? <a href={href} target="_blank" rel="noreferrer" className="text-brand underline">{children} ↗</a> : <span className="text-muted">Belum ada</span>;

export default async function TagihanDetail({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const session = await requireSession();
  if (!session.can("supplier_invoice", "view")) return <Forbidden roleName={session.roleName} what="Tagihan Supplier" />;
  const supabase = await createClient();
  const { data } = await supabase.from("supplier_invoices").select("*").eq("id", id).is("deleted_at", null).maybeSingle();
  if (!data) notFound();
  const i = { ...(data as unknown as Invoice), amount: Number((data as { amount: number }).amount) };

  let linked: { number: string; date: string; item: string; status: string; proof: string } | null = null;
  if (i.cpj_journal_id && i.cpj_line_no) {
    const { data: j } = await supabase.from("cash_journals").select("doc_number, journal_date, status, cash_journal_lines(line_no, description, proof)").eq("id", i.cpj_journal_id).maybeSingle();
    const jj = j as unknown as { doc_number: string; journal_date: string; status: string; cash_journal_lines: { line_no: number; description: string; proof: string | null }[] } | null;
    const line = jj?.cash_journal_lines.find((l) => l.line_no === i.cpj_line_no);
    if (jj && line) linked = { number: jj.doc_number, date: jj.journal_date, item: line.description, status: jj.status, proof: line.proof ?? "" };
  }
  let candidates: Candidate[] = [];
  if (!linked) {
    const { data: c } = await supabase.rpc("supplier_invoice_candidates", { p_id: id });
    candidates = ((c ?? []) as unknown as Candidate[]).map((x) => ({ ...x, amount: Number(x.amount) }));
  }
  const late = isOverdue(i, todayIso());
  const can = { edit: session.can("supplier_invoice", "edit"), create: session.can("supplier_invoice", "create"), remove: session.can("supplier_invoice", "delete") };

  return (
    <div className="max-w-5xl">
      <p className="text-sm text-muted"><Link href="/tagihan-supplier" className="underline">Tagihan Supplier</Link> › {i.supplier_name}</p>
      <div className="mt-1 flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-3xl font-bold">{i.supplier_name}</h1>
        <div className="flex items-center gap-3">
          <span className={`rounded-full px-4 py-1 text-lg font-semibold ${i.status === "PAID" ? "bg-green-100 text-green-800" : late ? "bg-danger-bg text-danger" : "bg-yellow-100 text-yellow-900"}`}>{i.status === "PAID" ? "Lunas" : late ? "Lewat jatuh tempo" : "Belum dibayar"}</span>
          {can.edit && <Link href={`/tagihan-supplier/${id}/ubah`} className="rounded-md border-2 border-brand px-5 py-2 text-lg font-semibold text-brand hover:bg-background">Ubah</Link>}
        </div>
      </div>
      <div className="mt-5 grid gap-5 lg:grid-cols-2">
        <Card title="Tagihan">
          <Dl rows={[
            ["A/C", i.ac], ["Nomor invoice", i.invoice_no || "-"], ["Nomor PR", i.pr_number || "-"], ["Tanggal invoice", tgl(i.invoice_date)],
            ["Jatuh tempo", tgl(i.due_date)], ["Jumlah", rp(i.amount)], ...(i.status === "PAID" ? [["Tanggal lunas", tgl(i.paid_at)] as [string, string]] : []),
          ]} />
        </Card>
        <Card title="Rekening tujuan">
          <Dl rows={[["Bank", i.bank || "-"], ["Nomor rekening", i.account_no || "-"], ["Atas nama", i.account_name || "-"], ["Kode supplier", i.supplier_code || "-"]]} />
        </Card>
      </div>
      <div className="mt-5 grid gap-5 lg:grid-cols-2">
        <Card title="Berkas di Google Drive">
          <Dl rows={[["Invoice", <Open key="a" href={i.invoice_link}>Buka</Open>], ["Bukti pembayaran", <Open key="b" href={i.pay_proof_link}>Buka</Open>], ...(linked?.proof ? [["Folder CPJ", <Open key="c" href={linked.proof}>Buka</Open>] as [string, React.ReactNode]] : [])]} />
        </Card>
        {(i.aop_ref || i.inv_ref || i.note) && (
          <Card title="Catatan">
            {i.note && <p className="mb-2">{i.note}</p>}
            {(i.aop_ref || i.inv_ref) && <p className="text-sm text-muted">Dari sheet lama: {[i.aop_ref && `AoP "${i.aop_ref}"`, i.inv_ref && `INV "${i.inv_ref}"`].filter(Boolean).join(", ")}</p>}
          </Card>
        )}
      </div>
      <div className="mt-6">
        <InvoiceActions id={id} status={i.status} can={can}
          linked={linked ? { number: linked.number, date: linked.date, item: linked.item, status: linked.status } : null} candidates={candidates} />
      </div>
    </div>
  );
}
