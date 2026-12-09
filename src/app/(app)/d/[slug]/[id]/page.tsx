import { Fragment } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requireSession } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { Forbidden } from "@/components/forbidden";
import { PdfPreview } from "@/components/qurban/pdf-preview";
import { DocStatusBadge } from "@/components/doc-status-badge";
import { DocActions, PrintButton } from "@/components/doc-actions";
import { CONFIGS, editableIn } from "@/lib/docs/config";
import { DocFlow, DoSteps } from "@/components/doc-flow";
import { cellText, fmtDate, fmtQty, fmtRupiah, isNumericKind, fmtDateTime } from "@/lib/docs/format";
import type { Rule } from "@/lib/docs/rules";
import { pmtTotals, PMT_COLS } from "@/lib/docs/pmt";
import { JCP_FLAG_BG, JCP_FLAGS, JCP_SUMMARY_LABELS, isPettyLine, jcpPrintNumber, jcpTotals, parseDetails, planAmount, realAmount } from "@/lib/docs/jcp";
import { loadNames } from "@/lib/pr/data";
import { CRJ_SOURCE_LABEL, sumBy } from "@/lib/docs/crj";
import { CW_CATS, cwCatFromCode, cwTotals, type CwCat } from "@/lib/docs/cw";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NOTICES: Record<string, string> = { disimpan: "Draf tersimpan.", status: "Status dokumen diperbarui.", final: "Penimbangan final. Stok sudah masuk atas nama kode sapi ini." };
const relOne = <T,>(v: T | T[] | null | undefined): T | null => (Array.isArray(v) ? (v[0] ?? null) : (v ?? null));
const fmt3 = (n: number) => n.toLocaleString("id-ID", { minimumFractionDigits: 3, maximumFractionDigits: 3 });

const NEXT: Record<string, { when: string[]; label: string; href: (id: string) => string; module: string }[]> = {
  ro: [
    { when: ["CONFIRMED"], label: "Buat Production Order", href: (id) => `/d/prod/baru?ro=${id}`, module: "production_order" },
    { when: ["CONFIRMED"], label: "Buat Packing List", href: (id) => `/d/pl/baru?ro=${id}`, module: "packing_list" },
  ],
  prod: [{ when: ["APPROVED"], label: "Buat Packing List", href: (id) => `/d/pl/baru?po=${id}`, module: "packing_list" }],
  pl: [
    { when: ["PACKED", "DELIVERED"], label: "Buat Invoice", href: (id) => `/d/inv/baru?pl=${id}`, module: "invoice" },
    { when: ["PACKED", "DELIVERED"], label: "Buat Surat Jalan", href: (id) => `/d/do/baru?pl=${id}`, module: "delivery_order" },
  ],
  cw: [
    { when: ["FINAL"], label: "Buat Analisa Pembelian", href: (id) => `/d/ap/baru?cw=${id}`, module: "purchase_analysis" },
    { when: ["FINAL"], label: "Jual non-karkas", href: (id) => `/d/ncs/baru?cw=${id}`, module: "noncarcass_sale" },
  ],
  inv: [{ when: ["ISSUED", "PARTIAL"], label: "Catat pembayaran (CRJ)", href: (id) => `/d/jcr/baru?inv=${id}`, module: "crj" }],
  ncs: [{ when: ["CONFIRMED"], label: "Catat pembayaran (CRJ)", href: (id) => `/d/jcr/baru?ncs=${id}`, module: "crj" }],
};

export default async function DocDetailPage({
  params, searchParams,
}: {
  params: Promise<{ slug: string; id: string }>;
  searchParams: Promise<{ ok?: string; err?: string }>;
}) {
  const { slug, id } = await params;
  const sp = await searchParams;
  const cfg = CONFIGS[slug];
  if (!cfg || !UUID.test(id)) notFound();
  const session = await requireSession();
  if (!session.can(cfg.module, "view")) return <Forbidden roleName={session.roleName} what={cfg.title} />;

  const supabase = await createClient();
  const childSel = cfg.children.map((c) => `${c.table}(${c.select})`).join(", ");
  const { data } = await supabase.from(cfg.table).select(`${cfg.select}${childSel ? ", " + childSel : ""}`).eq("id", id).is("deleted_at", null).maybeSingle();
  const doc = data as unknown as Record<string, unknown> | null;
  if (!doc) notFound();
  const status = String(doc.status);

  const [{ data: rules }, { data: history }, analysis] = await Promise.all([
    supabase.from("doc_rules").select("*").eq("doc_type", cfg.type).eq("from_status", status),
    supabase.from("doc_status_history").select("*").eq("doc_type", cfg.type).eq("doc_id", id).order("id"),
    cfg.extra === "analysis" ? supabase.from("v_purchase_analysis").select("*").eq("id", id).maybeSingle() : Promise.resolve({ data: null }),
  ]);
  const allowed = ((rules ?? []) as Rule[]).filter((r) => session.can(r.module, r.action));
  const names = await loadNames(supabase, (history ?? []).map((h) => h.changed_by as string));
  const legacyDo = slug === "do" && doc.is_legacy === true;   // surat jalan arsip: tanpa Packing List, barang tersimpan sendiri
  const { data: legacyItems } = legacyDo
    ? await supabase.from("do_legacy_items").select("id, line_no, description, item_type, qty_text").eq("do_id", id).order("line_no")
    : { data: null };
  const canEdit = editableIn(slug, status) && session.can(cfg.module, "edit") && !legacyDo;
  const next = (NEXT[slug] ?? []).filter((n) => n.when.includes(status) && session.can(n.module, "create"));
  const a = analysis.data as Record<string, number | string> | null;

  return (
    <div className="max-w-[1800px]">
      <Link href={`/d/${slug}`} className="no-print underline">&larr; Semua {cfg.title}</Link>
      <div className="mt-3 flex flex-wrap items-center gap-4">
        <h1 className="text-3xl font-bold">{String(doc.doc_number)}</h1>
        <DocStatusBadge status={status} />
      </div>
      {slug === "inv" && session.can("invoice", "export") && status !== "DRAFT" && (
        <p className="no-print mt-4 flex flex-wrap items-center gap-3">
          <PdfPreview href={`/d/inv/${id}/export`} title={`Invoice ${String(doc.doc_number)}`} xlsx={`/d/inv/${id}/export`} />
          <a href={`/d/inv/${id}/export?format=pdf`} className="rounded-full border border-line bg-surface px-4 py-1.5 font-semibold hover:bg-background">PDF</a>
          <a href={`/d/inv/${id}/export`} className="rounded-full border border-line bg-surface px-4 py-1.5 font-semibold hover:bg-background">Excel</a>
        </p>
      )}
      {slug === "do" && session.can("delivery_order", "export") && status !== "DRAFT" && (
        <p className="no-print mt-4 flex flex-wrap items-center gap-3">
          <PdfPreview href={`/d/do/${id}/export`} title={`Surat Jalan ${String(doc.doc_number)}`} xlsx={`/d/do/${id}/export`} />
          <a href={`/d/do/${id}/export?format=pdf`} className="rounded-full border border-line bg-surface px-4 py-1.5 font-semibold hover:bg-background">PDF</a>
          <a href={`/d/do/${id}/export`} className="rounded-full border border-line bg-surface px-4 py-1.5 font-semibold hover:bg-background">Excel</a>
        </p>
      )}
      {(slug === "ro" || slug === "prod" || slug === "pl") && session.can(slug === "ro" ? "ro" : slug === "prod" ? "production_order" : "packing_list", "export") && (
        <p className="no-print mt-4 flex flex-wrap items-center gap-3">
          <PdfPreview href={`/d/${slug}/${id}/export`} title={`${slug === "ro" ? "Realisasi Order" : slug === "prod" ? "Production Order" : "Packing List"} ${String(doc.doc_number)}`} xlsx={`/d/${slug}/${id}/export`} />
          <a href={`/d/${slug}/${id}/export?format=pdf`} className="rounded-full border border-line bg-surface px-4 py-1.5 font-semibold hover:bg-background">PDF</a>
          <a href={`/d/${slug}/${id}/export`} className="rounded-full border border-line bg-surface px-4 py-1.5 font-semibold hover:bg-background">Excel</a>
        </p>
      )}
      {slug === "jcp" && session.can("cpj_journal", "export") && (
        <p className="no-print mt-4 flex flex-wrap items-center gap-3">
          <PdfPreview href={`/d/jcp/${id}/export`} title={`Cash Payment Journal ${jcpPrintNumber(String(doc.doc_number), status)}`} xlsx={`/d/jcp/${id}/export`} />
          <a href={`/d/jcp/${id}/export?format=pdf`} className="rounded-full border border-line bg-surface px-4 py-1.5 font-semibold hover:bg-background">PDF</a>
          <a href={`/d/jcp/${id}/export`} className="rounded-full border border-line bg-surface px-4 py-1.5 font-semibold hover:bg-background">Excel</a>
        </p>
      )}
      {slug === "kw" && session.can("kwitansi", "export") && (
        <p className="no-print mt-4 flex flex-wrap items-center gap-3">
          <PdfPreview href={`/d/kw/${id}/export`} title={`Kwitansi ${String(doc.doc_number)}`} />
          <a href={`/d/kw/${id}/export?format=pdf`} className="rounded-full border border-line bg-surface px-4 py-1.5 font-semibold hover:bg-background">PDF</a>
        </p>
      )}
      {slug === "ap" && session.can("purchase_analysis", "export") && (
        <p className="no-print mt-4 flex flex-wrap items-center gap-3">
          <PdfPreview href={`/d/ap/${id}/export`} title={`Analisa Pembelian ${String(doc.doc_number)}`} xlsx={`/d/ap/${id}/export`} />
          <a href={`/d/ap/${id}/export?format=pdf`} className="rounded-full border border-line bg-surface px-4 py-1.5 font-semibold hover:bg-background">PDF</a>
          <a href={`/d/ap/${id}/export`} className="rounded-full border border-line bg-surface px-4 py-1.5 font-semibold hover:bg-background">Excel</a>
        </p>
      )}
      {slug === "pmt" && session.can("store_income", "export") && (
        <p className="no-print mt-4 flex flex-wrap items-center gap-3">
          <PdfPreview href={`/d/pmt/${id}/export`} title={`Pemasukan Toko ${String(doc.doc_number)}`} xlsx={`/d/pmt/${id}/export`} />
          <a href={`/d/pmt/${id}/export?format=pdf`} className="rounded-full border border-line bg-surface px-4 py-1.5 font-semibold hover:bg-background">PDF</a>
          <a href={`/d/pmt/${id}/export`} className="rounded-full border border-line bg-surface px-4 py-1.5 font-semibold hover:bg-background">Excel</a>
        </p>
      )}
      {sp.err && <p role="alert" className="no-print mt-4 rounded-md bg-danger-bg px-4 py-3 text-danger">Draf tersimpan, tetapi belum bisa difinalkan: {sp.err.slice(0, 300)}</p>}
      {sp.ok && NOTICES[sp.ok] && !sp.err && <p role="status" className="no-print mt-4 rounded-md bg-warn-bg px-4 py-3">{NOTICES[sp.ok]}</p>}

      <dl className="mt-6 grid gap-x-8 gap-y-3 rounded-lg border border-line bg-surface p-5 md:grid-cols-2 min-[1500px]:grid-cols-3">
        {cfg.summary.map((c) => (
          <div key={c.path}><dt className="text-muted">{c.label}</dt><dd className="text-lg">{cellText(c, doc)}</dd></div>
        ))}
      </dl>
      {slug === "ro" && typeof doc.customer_po_url === "string" && doc.customer_po_url && (
        <p className="no-print mt-4"><a href={doc.customer_po_url} target="_blank" rel="noopener noreferrer" className="rounded-md border-2 border-brand px-5 py-2.5 text-lg font-semibold text-brand hover:bg-background">Buka lampiran PO customer</a></p>
      )}

      {legacyDo && (
        <section className="mt-6" aria-labelledby="t-legacy">
          <p role="note" className="rounded-md bg-warn-bg px-4 py-3">Dokumen arsip dari surat jalan lama (Google Sheets). Barang di bawah ini disalin apa adanya dari dokumen asli{doc.pl_id ? "" : ", dan dokumen ini tidak punya Packing List"}.</p>
          <h2 id="t-legacy" className="mt-6 text-2xl font-bold">Barang (dokumen arsip)</h2>
          <div className="mt-3 overflow-x-auto rounded-lg border border-line bg-surface">
            <table className="w-full text-left text-lg">
              <thead className="border-b border-line bg-background"><tr><th scope="col" className="px-4 py-3 font-semibold">No</th><th scope="col" className="px-4 py-3 font-semibold">Deskripsi</th><th scope="col" className="px-4 py-3 font-semibold">Jenis</th><th scope="col" className="px-4 py-3 font-semibold">Keterangan</th></tr></thead>
              <tbody>
                {(legacyItems ?? []).map((r) => (
                  <tr key={String(r.id)} className="border-b border-line last:border-0"><td className="px-4 py-3">{String(r.line_no)}</td><td className="px-4 py-3">{String(r.description ?? "-")}</td><td className="px-4 py-3">{String(r.item_type ?? "-")}</td><td className="px-4 py-3">{String(r.qty_text ?? "-")}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
      {slug === "do" && (
        <>
          <DoSteps status={status} />
          {typeof doc.scan_url === "string" && doc.scan_url && (
            <p className="no-print mt-4"><a href={doc.scan_url} target="_blank" rel="noopener noreferrer" className="rounded-md border-2 border-brand px-5 py-2.5 text-lg font-semibold text-brand hover:bg-background">Buka scan surat jalan (Google Drive)</a></p>
          )}
        </>
      )}
      {(["ro", "prod", "pl", "do", "inv"] as const).includes(slug as "ro") && (
        <DocFlow supabase={supabase} kind={slug as "ro" | "prod" | "pl" | "do" | "inv"} id={id}
          access={{ ro: session.can("ro", "view"), prod: session.can("production_order", "view"), pl: session.can("packing_list", "view"), inv: session.can("invoice", "view"), do: session.can("delivery_order", "view") }} />
      )}

      {slug === "pmt" && (() => {
        const t = pmtTotals((doc.store_income_lines as Record<string, number>[]) ?? [], (doc.store_income_receivables as { amount: number }[]) ?? []);
        const L: Record<string, string> = { cash: "Cash", qris: "QRIS", debit: "Debit", tf: "TF Rek HMI", deposited: "Disetor" };
        return (
          <section className="mt-6 rounded-lg border border-line bg-surface p-5" aria-labelledby="tot-pmt">
            <h2 id="tot-pmt" className="text-2xl font-bold">Total</h2>
            <dl className="mt-3 grid gap-x-8 gap-y-2 md:grid-cols-3">
              {PMT_COLS.map((c) => <div key={c}><dt className="text-muted">{L[c]}</dt><dd className="text-lg font-semibold">{fmtRupiah(t[c])}</dd></div>)}
              <div><dt className="text-muted">Uang cash yang harus disetor</dt><dd className="text-lg font-semibold">{fmtRupiah(t.mustDeposit)}</dd></div>
              <div><dt className="text-muted">Total piutang</dt><dd className="text-lg font-semibold">{fmtRupiah(t.receivables)}</dd></div>
              <div><dt className="text-muted">Total Pendapatan</dt><dd className="text-xl font-bold">{fmtRupiah(t.income)}</dd></div>
            </dl>
          </section>
        );
      })()}

      {a && (
        <section className="mt-6" aria-labelledby="hasil">
          <h2 id="hasil" className="text-2xl font-bold">Hasil analisa</h2>
          <dl className="mt-3 grid gap-3 md:grid-cols-3">
            {[
              ["Berat hidup", `${fmtQty(Number(a.live_weight))} kg`], ["Berat karkas", `${fmtQty(Number(a.carcass_weight))} kg`], ["Karkas dari berat hidup", `${fmtQty(Number(a.carcass_pct))}%`],
              ["Berat daging", `${fmtQty(Number(a.meat_weight))} kg`], ["Daging dari karkas", `${fmtQty(Number(a.meat_pct))}%`], ["Harga karkas per kg", fmtRupiah(Number(a.carcass_price_per_kg))],
              ["Hasil penjualan item", fmtRupiah(Number(a.revenue))], ["Penjualan non-karkas", fmtRupiah(Number(a.noncarcass_amount))], ["Total biaya", fmtRupiah(Number(a.total_cost))],
              ...(a.lower_side !== null ? [["Lower Side", `${fmtQty(Number(a.lower_side))} kg`]] : []), ...(a.upper_side !== null ? [["Upper Side", `${fmtQty(Number(a.upper_side))} kg`]] : []),
            ].map(([k, v]) => (
              <div key={k} className="rounded-lg border border-line bg-surface p-4"><dt className="text-muted">{k}</dt><dd className="text-xl font-semibold tabular-nums">{v}</dd></div>
            ))}
            <div className={`rounded-lg border-2 p-4 md:col-span-3 ${Number(a.profit) < 0 ? "border-danger bg-danger-bg" : "border-brand bg-surface"}`}>
              <dt className="text-muted">Keuntungan (hasil item + non-karkas − total biaya)</dt>
              <dd className="text-2xl font-bold tabular-nums">{fmtRupiah(Number(a.profit))}</dd>
            </div>
          </dl>
        </section>
      )}

      {slug === "jcr" && (() => {
        const rows = ((doc.cash_receipt_lines as Record<string, unknown>[] | undefined) ?? []).slice().sort((x, y) => Number(x.line_no) - Number(y.line_no));
        const total = rows.reduce((t, r) => t + Number(r.amount), 0);
        const accName = (r: Record<string, unknown>) => relOne(r.accounts as { name: string } | { name: string }[] | null)?.name ?? "-";
        const perSource = sumBy(rows, (r) => String(r.source), (r) => Number(r.amount));
        const perAccount = sumBy(rows, accName, (r) => Number(r.amount));
        return (
          <>
            <section className="mt-8" aria-labelledby="t-crj-lines">
              <h2 id="t-crj-lines" className="text-2xl font-bold">Baris penerimaan</h2>
              <div className="mt-3 overflow-x-auto rounded-lg border border-line bg-surface">
                <table className="w-full min-w-[800px] text-left text-lg">
                  <thead className="border-b border-line bg-background">
                    <tr>{["#", "Sumber", "Tanggal", "Keterangan", "Rekening/Kas", "Jumlah", "Bukti"].map((h) => <th key={h} scope="col" className={`px-4 py-3 font-semibold ${h === "Jumlah" ? "text-right" : ""}`}>{h}</th>)}</tr>
                  </thead>
                  <tbody>
                    {rows.map((r, i) => (
                      <tr key={String(r.id)} className="border-b border-line last:border-0">
                        <td className="px-4 py-3 text-muted">{i + 1}</td><td className="px-4 py-3">{CRJ_SOURCE_LABEL[String(r.source)] ?? String(r.source)}</td>
                        <td className="px-4 py-3 whitespace-nowrap">{fmtDate(String(r.trans_date))}</td><td className="px-4 py-3">{String(r.description)}</td>
                        <td className="px-4 py-3">{accName(r)}</td><td className="px-4 py-3 text-right tabular-nums">{fmtRupiah(Number(r.amount))}</td><td className="px-4 py-3">{String(r.proof ?? "")}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot><tr className="bg-background font-semibold"><td className="px-4 py-3" colSpan={5}>Total diterima</td><td className="px-4 py-3 text-right tabular-nums">{fmtRupiah(total)}</td><td /></tr></tfoot>
                </table>
              </div>
            </section>
            <section className="mt-6 grid gap-6 md:grid-cols-2" aria-label="Rekap penerimaan">
              <div className="rounded-lg border border-line bg-surface p-4">
                <h3 className="mb-2 font-bold uppercase tracking-wide text-muted">Per sumber</h3>
                {perSource.map(([k, v]) => <p key={k} className="flex justify-between text-lg"><span>{CRJ_SOURCE_LABEL[k] ?? k}</span><b className="tabular-nums">{fmtRupiah(v)}</b></p>)}
              </div>
              <div className="rounded-lg border border-line bg-surface p-4">
                <h3 className="mb-2 font-bold uppercase tracking-wide text-muted">Per rekening/kas</h3>
                {perAccount.map(([k, v]) => <p key={k} className="flex justify-between text-lg"><span>{k}</span><b className="tabular-nums">{fmtRupiah(v)}</b></p>)}
              </div>
            </section>
          </>
        );
      })()}

      {slug === "jcp" && (() => {
        const rows = ((doc.cash_journal_lines as Record<string, unknown>[] | undefined) ?? []).slice().sort((x, y) => Number(x.line_no) - Number(y.line_no));
        const done = status === "REALIZED";
        const nums = rows.map((r) => ({ price: Number(r.price), qty: Number(r.qty), flag: String(r.flag), real_price: r.real_price as number | null, real_qty: r.real_qty as number | null }));
        const t = jcpTotals(nums, done);
        const flagLabel = Object.fromEntries(JCP_FLAGS.map((f) => [f.value, f.label]));
        return (
          <section className="mt-8" aria-labelledby="t-jcp">
            <h2 id="t-jcp" className="text-2xl font-bold">Baris jurnal</h2>
            <div className="mt-3 overflow-x-auto rounded-lg border border-line bg-surface">
              <table className="w-full min-w-[1100px] text-left">
                <thead className="border-b border-line bg-background">
                  <tr>{["No", "Tanggal", "A/C", "Kode", "Description", "Price", "Qty", "Unit", "Amount", "Real. Price", "Real. Qty", "Real. Amount", "Bukti"].map((h, i) => <th key={h} scope="col" className={`px-3 py-3 font-semibold ${i >= 5 && i !== 7 && i !== 12 ? "text-right" : ""}`}>{h}</th>)}</tr>
                </thead>
                <tbody>
                  {rows.map((r, i) => {
                    const ra = realAmount(nums[i], done);
                    return (
                      <tr key={String(r.id)} className={`border-b border-line last:border-0 ${JCP_FLAG_BG[String(r.flag)] ?? ""}`} title={flagLabel[String(r.flag)]}>
                        <td className="px-3 py-2 text-muted">{i + 1}</td>
                        <td className="whitespace-nowrap px-3 py-2">{r.trans_date ? fmtDate(String(r.trans_date)) : "-"}</td>
                        <td className="px-3 py-2 font-semibold">{String(r.ac ?? "")}</td>
                        <td className="px-3 py-2 font-semibold">{String(r.code ?? "")}</td>
                        <td className="px-3 py-2">{String(r.description)}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{fmtRupiah(Number(r.price))}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{fmtQty(Number(r.qty))}</td>
                        <td className="px-3 py-2">{String(r.unit ?? "")}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{fmtRupiah(planAmount(nums[i]))}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{r.real_price === null ? "-" : fmtRupiah(Number(r.real_price))}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{r.real_qty === null ? "-" : fmtQty(Number(r.real_qty))}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{ra === null ? "-" : fmtRupiah(ra)}</td>
                        <td className="px-3 py-2">{/^https?:\/\//.test(String(r.proof ?? "")) ? <a className="font-semibold text-brand underline" href={String(r.proof)} target="_blank" rel="noopener noreferrer">Buka folder</a> : String(r.proof ?? "")}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {rows.map((r, i) => {
              if (!isPettyLine(r.description) || ["REJECTED", "INCOMING"].includes(String(r.flag))) return null;
              const ds = parseDetails(r.details);
              const target = realAmount(nums[i], true) ?? 0;
              const sum = ds.reduce((x, d) => x + (Number(d.amount.replace(/\./g, "").replace(",", ".")) || 0), 0);
              return (
                <div key={`pc-${String(r.id)}`} className="mt-5 rounded-lg border border-line bg-surface p-4">
                  <h3 className="text-lg font-bold">Rincian Petty Cash (baris {i + 1}): digunakan untuk apa saja</h3>
                  {ds.length === 0 ? <p className="mt-2 text-muted">Belum ada rincian.</p> : (
                    <div className="mt-2 overflow-x-auto">
                      <table className="w-full min-w-[640px] text-left">
                        <thead className="border-b border-line"><tr>{["No", "Tanggal", "Digunakan untuk", "Jumlah", "Dokumen"].map((h) => <th key={h} scope="col" className={`px-3 py-2 font-semibold ${h === "Jumlah" ? "text-right" : ""}`}>{h}</th>)}</tr></thead>
                        <tbody>
                          {ds.map((d, k) => (
                            <tr key={d.no} className="border-b border-line last:border-0">
                              <td className="px-3 py-2 text-muted">{k + 1}</td>
                              <td className="whitespace-nowrap px-3 py-2">{d.date ? fmtDate(d.date) : "-"}</td>
                              <td className="px-3 py-2">{d.text}</td>
                              <td className="px-3 py-2 text-right tabular-nums">{fmtRupiah(Number(d.amount.replace(/\./g, "").replace(",", ".")) || 0)}</td>
                              <td className="px-3 py-2">{/^https?:\/\//.test(d.proof) ? <a className="font-semibold text-brand underline" href={d.proof} target="_blank" rel="noopener noreferrer">Buka folder</a> : <span className="text-muted">Belum ada</span>}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                  <p className="mt-2">Total rincian <b className="tabular-nums">{fmtRupiah(sum)}</b> dari realisasi <b className="tabular-nums">{fmtRupiah(target)}</b>
                    {sum === target ? <span className="ml-2 font-semibold text-green-800">sudah sama</span> : <span className="ml-2 font-semibold text-danger">selisih {fmtRupiah(Math.abs(target - sum))}</span>}</p>
                </div>
              );
            })}
            <p className="mt-2 text-sm text-muted">Warna baris: kuning = terbayarkan oleh non rekening CPJ, oranye = over budget CPJ sebelumnya, merah = permintaan ditolak, biru muda = uang masuk.</p>
            <dl className="mt-4 grid gap-x-8 gap-y-3 rounded-lg border border-line bg-surface p-5 md:grid-cols-2 min-[1500px]:grid-cols-3">
              {JCP_SUMMARY_LABELS.map(([k, label]) => <div key={k}><dt className="text-muted">{label}</dt><dd className="text-xl font-semibold tabular-nums">{fmtRupiah(t[k])}</dd></div>)}
            </dl>
            {status === "ACC" && <p className="no-print mt-4 rounded-md bg-warn-bg px-4 py-3">Dana sudah di-ACC Owner. Klik “Ubah draf” untuk mengisi harga, qty, dan bukti realisasi, lalu pilih “Selesaikan realisasi”.</p>}
          </section>
        );
      })()}

      {slug === "cw" && (() => {
        const raw = ((doc.cw_items as Record<string, unknown>[] | undefined) ?? []).slice().sort((x, y) => Number(x.line_no) - Number(y.line_no));
        const items = raw.map((r) => {
          const p = relOne(r.products as { name: string; product_categories: { code: string } | { code: string }[] | null } | null);
          const nn = relOne(r.non_carcass_types as { name: string } | null);
          return { name: p?.name ?? nn?.name ?? "-", cat: (p ? cwCatFromCode(relOne(p.product_categories)?.code) : "Non-Karkas") as CwCat, weight: Number(r.weight) };
        });
        const carcass = Number(doc.carcass_weight);
        const t = cwTotals(items, carcass);
        const tiles: [string, string][] = [
          ["Berat hidup", doc.live_weight === null ? "-" : `${fmt3(Number(doc.live_weight))} Kg`], ["Karkas", `${fmt3(carcass)} Kg`], ["Total hasil", `${fmt3(t.total)} Kg`],
          ["% daging terhadap karkas", t.meatPct === null ? "-" : `${t.meatPct.toFixed(2).replace(".", ",")}%`], ...CW_CATS.map((k) => [k, fmt3(t.byCat[k])] as [string, string]),
        ];
        return (
          <>
            <section className="mt-6" aria-labelledby="cw-ring">
              <h2 id="cw-ring" className="sr-only">Ringkasan hasil potong</h2>
              <dl className="grid gap-3 sm:grid-cols-2 md:grid-cols-4">
                {tiles.map(([k, v]) => <div key={k} className="rounded-lg border border-line bg-surface p-4"><dt className="text-muted">{k}</dt><dd className="text-xl font-semibold tabular-nums">{v}</dd></div>)}
              </dl>
              {status === "FINAL" && <p className="mt-3 text-muted">Stok daging, tulang dan jeroan sudah masuk atas nama kode sapi {String(doc.cow_number)} ({String(doc.doc_number)}). Item Non-Karkas hanya dicatat, tidak masuk stok.</p>}
            </section>
            <section className="mt-8" aria-labelledby="t-items">
              <h2 id="t-items" className="text-2xl font-bold">Rincian per item</h2>
              <div className="mt-3 overflow-x-auto rounded-lg border border-line bg-surface">
                <table className="w-full min-w-[640px] text-left text-lg">
                  <thead className="border-b border-line bg-background">
                    <tr><th scope="col" className="px-4 py-3 font-semibold">#</th><th scope="col" className="px-4 py-3 font-semibold">Item</th><th scope="col" className="px-4 py-3 font-semibold">Kategori</th><th scope="col" className="px-4 py-3 text-right font-semibold">Berat (Kg)</th><th scope="col" className="px-4 py-3 text-right font-semibold">% daging dari karkas</th></tr>
                  </thead>
                  <tbody>
                    {CW_CATS.filter((k) => items.some((i) => i.cat === k)).map((k) => (
                      <Fragment key={k}>
                        <tr className="border-b border-line bg-background font-semibold"><td className="px-4 py-2" colSpan={3}>{k}</td><td className="px-4 py-2 text-right tabular-nums">{fmt3(t.byCat[k])}</td><td className="px-4 py-2 text-right tabular-nums">{k === "Daging" && carcass > 0 ? `${((t.byCat.Daging / carcass) * 100).toFixed(2).replace(".", ",")}%` : "-"}</td></tr>
                        {items.filter((i) => i.cat === k).map((i, n) => (
                          <tr key={`${k}-${n}`} className="border-b border-line">
                            <td className="px-4 py-2 text-muted">{n + 1}</td><td className="px-4 py-2">{i.name}</td><td className="px-4 py-2">{k}</td>
                            <td className="px-4 py-2 text-right tabular-nums">{fmt3(i.weight)}</td>
                            <td className="px-4 py-2 text-right tabular-nums">{k === "Daging" && carcass > 0 ? `${((i.weight / carcass) * 100).toFixed(2).replace(".", ",")}%` : "-"}</td>
                          </tr>
                        ))}
                      </Fragment>
                    ))}
                    <tr className="bg-background font-semibold"><td className="px-4 py-3" colSpan={3}>Total hasil</td><td className="px-4 py-3 text-right tabular-nums">{fmt3(t.total)}</td><td className="px-4 py-3 text-right">-</td></tr>
                  </tbody>
                </table>
              </div>
            </section>
          </>
        );
      })()}

      {cfg.children.map((c) => {
        if (slug === "jcp" || slug === "cw" || slug === "jcr") return null;
        const rows = ((doc[c.table] as Record<string, unknown>[] | undefined) ?? []).slice().sort((x, y) => Number(x.line_no) - Number(y.line_no));
        if (rows.length === 0 && !c.required) return null;
        const totalVal = c.total ? rows.reduce((s, r) => s + Number(r[c.total!.qty]) * Number(r[c.total!.price]), 0) : null;
        const sumVal = c.sum ? rows.reduce((s, r) => s + Number(r[c.sum!.field]), 0) : null;
        return (
          <section key={c.key} className="mt-8" aria-labelledby={`t-${c.key}`}>
            <h2 id={`t-${c.key}`} className="text-2xl font-bold">{c.title}</h2>
            <div className="mt-3 overflow-x-auto rounded-lg border border-line bg-surface">
              <table className="w-full text-left text-lg">
                <thead className="border-b border-line bg-background">
                  <tr>{c.columns.map((col) => <th key={col.path} scope="col" className={`px-4 py-3 font-semibold ${isNumericKind(col.kind) ? "text-right" : ""}`}>{col.label}</th>)}</tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={String(r.id)} className="border-b border-line last:border-0">
                      {c.columns.map((col) => <td key={col.path} className={`px-4 py-3 ${isNumericKind(col.kind) ? "text-right tabular-nums" : ""}`}>{cellText(col, r)}</td>)}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {totalVal !== null && <p className="mt-2 text-right text-lg font-semibold">{c.total!.label}: {fmtRupiah(totalVal)}</p>}
            {sumVal !== null && <p className="mt-2 text-right text-lg font-semibold">{c.sum!.label}: {c.columns.find((x) => x.path === c.sum!.field)?.kind === "money" ? fmtRupiah(sumVal) : `${fmtQty(sumVal)} kg`}</p>}
          </section>
        );
      })}

      <div className="no-print mt-8 flex flex-wrap gap-3">
        {canEdit && <Link href={`/d/${slug}/${id}/ubah`} className="rounded-md border-2 border-brand px-5 py-2.5 text-lg font-semibold text-brand hover:bg-background">{status === "ACC" ? "Isi realisasi" : "Ubah draf"}</Link>}
        {slug === "jcp" && status !== "VOID" && (session.can("cpj_journal", "edit") || session.can("cpj_docs", "create")) && (
          <Link href={`/d/jcp/${id}/dokumen`} className="rounded-md border-2 border-brand px-5 py-2.5 text-lg font-semibold text-brand hover:bg-background">{session.can("cpj_journal", "edit") ? "Lengkapi dokumen" : "Unggah dokumen"}</Link>
        )}
        {next.map((n) => <Link key={n.label} href={n.href(id)} className="rounded-md border-2 border-brand px-5 py-2.5 text-lg font-semibold text-brand hover:bg-background">{n.label}</Link>)}
        <PrintButton />
      </div>

      {allowed.length > 0 && (
        <section className="no-print mt-8" aria-labelledby="aksi">
          <h2 id="aksi" className="mb-3 text-2xl font-bold">Tindakan</h2>
          <DocActions slug={slug} id={id} rules={allowed.map((r) => ({ to: r.to_status, label: r.label, needsNote: r.needs_note }))} />
        </section>
      )}

      <section className="mt-10" aria-labelledby="riwayat">
        <h2 id="riwayat" className="text-2xl font-bold">Riwayat status</h2>
        <ol className="mt-3 space-y-2">
          {(history ?? []).map((h) => (
            <li key={String(h.id)} className="rounded-md border border-line bg-surface px-4 py-3">
              <div className="flex flex-wrap items-center gap-3">
                <DocStatusBadge status={String(h.to_status)} />
                <span>{names[h.changed_by as string] ?? "-"}, {fmtDateTime(String(h.changed_at))}</span>
              </div>
              {h.note ? <p className="mt-1 text-muted">Catatan: {String(h.note)}</p> : null}
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
}
