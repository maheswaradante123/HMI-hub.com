import Link from "next/link";
import { requireSession } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { Forbidden } from "@/components/forbidden";
import { Empty, Head, Table, td, th } from "@/components/qurban/ui";
import { rp, tgl, todayIso } from "@/lib/qurban/format";
import { AC_OPTIONS, isOverdue, type Invoice } from "@/lib/tagihan";

const TABS = [
  { key: "belum", label: "Belum dibayar" },
  { key: "lunas", label: "Lunas" },
  { key: "semua", label: "Semua" },
] as const;

export default async function TagihanSupplier({ searchParams }: { searchParams: Promise<{ tab?: string; ac?: string; q?: string }> }) {
  const sp = await searchParams;
  const session = await requireSession();
  if (!session.can("supplier_invoice", "view")) return <Forbidden roleName={session.roleName} what="Tagihan Supplier" />;
  const supabase = await createClient();
  const { data } = await supabase.from("supplier_invoices").select("*").is("deleted_at", null).order("due_date", { ascending: true, nullsFirst: false }).limit(3000);
  const all = ((data ?? []) as unknown as Invoice[]).map((i) => ({ ...i, amount: Number(i.amount) }));
  const today = todayIso();
  const tab = TABS.find((t) => t.key === sp.tab) ?? TABS[0];
  const ac = (AC_OPTIONS as readonly string[]).includes(sp.ac ?? "") ? sp.ac! : "";
  const q = (sp.q ?? "").trim().toLowerCase();
  const inTab = (i: Invoice) => tab.key === "semua" || (tab.key === "belum" ? i.status === "UNPAID" : i.status === "PAID");
  const count = (key: string) => all.filter((i) => key === "semua" || (key === "belum" ? i.status === "UNPAID" : i.status === "PAID")).length;
  let rows = all.filter((i) => inTab(i) && (!ac || i.ac === ac) && (!q || [i.supplier_name, i.supplier_code, i.invoice_no, i.pr_number, i.account_name].some((v) => (v ?? "").toLowerCase().includes(q))));
  if (tab.key !== "belum") rows = rows.slice().sort((a, b) => (b.invoice_date ?? "").localeCompare(a.invoice_date ?? ""));
  const total = rows.reduce((s, i) => s + i.amount, 0);
  const lewat = rows.filter((i) => isOverdue(i, today)).length;
  const href = (over: Record<string, string>) => {
    const p = new URLSearchParams({ tab: tab.key, ...(ac ? { ac } : {}), ...(q ? { q } : {}), ...over });
    for (const [k, v] of [...p]) if (!v) p.delete(k);
    return `/tagihan-supplier?${p.toString()}`;
  };

  return (
    <div>
      <Head
        title="Tagihan Supplier"
        hint="Daftar invoice dari supplier beserta rekening tujuan dan jatuh tempo. Unggah bukti pembayaran di halaman tagihan: tagihan otomatis lunas dan bukti masuk ke baris CPJ yang membayarnya."
        action={session.can("supplier_invoice", "create") ? { href: "/tagihan-supplier/baru", label: "+ Tagihan baru" } : undefined}
      />
      <nav aria-label="Status tagihan" className="mt-5 flex flex-wrap gap-2 border-b border-line">
        {TABS.map((t) => {
          const on = t.key === tab.key;
          return (
            <Link key={t.key} href={href({ tab: t.key })} aria-current={on ? "page" : undefined}
              className={`-mb-px rounded-t-md border border-b-0 px-5 py-2.5 text-lg font-semibold ${on ? "border-line bg-surface text-brand" : "border-transparent text-muted hover:text-brand"}`}>
              {t.label} <span className="ml-1 rounded-full bg-chip px-2.5 py-0.5 text-base">{count(t.key)}</span>
            </Link>
          );
        })}
      </nav>
      <form method="get" className="mt-4 flex flex-wrap items-end gap-3">
        <input type="hidden" name="tab" value={tab.key} />
        <div>
          <label htmlFor="q" className="mb-1 block text-sm font-semibold text-muted">Cari supplier, no. invoice, atau PR</label>
          <input id="q" name="q" defaultValue={sp.q ?? ""} className="w-72 rounded-md border-2 border-line bg-white px-3 py-2 text-lg" autoComplete="off" />
        </div>
        <div>
          <label htmlFor="ac" className="mb-1 block text-sm font-semibold text-muted">A/C</label>
          <select id="ac" name="ac" defaultValue={ac} className="rounded-md border-2 border-line bg-white px-3 py-2 text-lg">
            <option value="">Semua</option>
            {AC_OPTIONS.map((a) => <option key={a} value={a}>{a}</option>)}
          </select>
        </div>
        <button type="submit" className="rounded-md border-2 border-brand px-5 py-2 text-lg font-semibold text-brand hover:bg-background">Terapkan</button>
      </form>
      <div className="mt-4 flex flex-wrap gap-3 text-lg">
        <span className="rounded-full bg-chip px-4 py-1.5">Tagihan: <b>{rows.length}</b></span>
        <span className="rounded-full bg-chip px-4 py-1.5">Jumlah: <b>{rp(total)}</b></span>
        {tab.key !== "lunas" && <span className={`rounded-full px-4 py-1.5 ${lewat ? "bg-danger-bg text-danger" : "bg-chip"}`}>Lewat jatuh tempo: <b>{lewat}</b></span>}
      </div>
      {rows.length === 0 ? <Empty>Tidak ada tagihan yang cocok.</Empty> : (
        <Table>
          <thead className="border-b border-line"><tr>
            {["A/C", "Supplier", "Rekening", "No. Invoice", "PR", "Tgl Invoice", "Jumlah", "Jatuh tempo", "Status", "CPJ"].map((h) => <th key={h} scope="col" className={th}>{h}</th>)}
          </tr></thead>
          <tbody>
            {rows.map((i) => {
              const late = isOverdue(i, today);
              return (
                <tr key={i.id} className="border-b border-line last:border-0">
                  <td className={td}>{i.ac}</td>
                  <td className={td}><Link href={`/tagihan-supplier/${i.id}`} className="font-semibold text-brand underline">{i.supplier_name}</Link>{i.supplier_code && <span className="block text-sm text-muted">{i.supplier_code}</span>}</td>
                  <td className={td}>{[i.bank, i.account_no].filter(Boolean).join(" ") || "-"}{i.account_name && <span className="block text-sm text-muted">{i.account_name}</span>}</td>
                  <td className={td}>{i.invoice_no || "-"}</td>
                  <td className={td}>{i.pr_number || "-"}</td>
                  <td className={td}>{tgl(i.invoice_date)}</td>
                  <td className={`${td} text-right tabular-nums`}>{rp(i.amount)}</td>
                  <td className={`${td} ${late ? "font-semibold text-danger" : ""}`}>{tgl(i.due_date)}</td>
                  <td className={td}>
                    <span className={`inline-block whitespace-nowrap rounded-full px-3 py-0.5 text-sm font-semibold ${i.status === "PAID" ? "bg-green-100 text-green-800" : late ? "bg-danger-bg text-danger" : "bg-yellow-100 text-yellow-900"}`}>{i.status === "PAID" ? "Lunas" : late ? "Lewat tempo" : "Belum dibayar"}</span>
                  </td>
                  <td className={td}>{i.cpj_journal_id ? <span className="text-green-800">Tertaut</span> : <span className="text-muted">Belum</span>}</td>
                </tr>
              );
            })}
          </tbody>
        </Table>
      )}
    </div>
  );
}
