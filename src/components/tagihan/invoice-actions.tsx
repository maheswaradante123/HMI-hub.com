"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { attachFile, deleteInvoice, linkInvoice, reopenInvoice, unlinkInvoice, type TState } from "@/app/(app)/tagihan-supplier/actions";
import { postJson, uploadOne } from "@/lib/drive/client";
import { rp, tgl } from "@/lib/qurban/format";
import type { Candidate } from "@/lib/tagihan";

const ACCEPT = ".pdf,.jpg,.jpeg,.png,.webp,.heic,.heif,.gif,.doc,.docx,.xls,.xlsx,.csv,.zip";
const btn = "rounded-md border-2 border-line px-4 py-2 font-semibold hover:bg-background disabled:opacity-60";
const primary = "rounded-md bg-brand px-5 py-2.5 text-lg font-semibold text-white hover:bg-brand-dark disabled:opacity-60";

type Linked = { number: string; date: string; item: string; status: string };

export function InvoiceActions({ id, status, linked, candidates, can }: {
  id: string; status: "UNPAID" | "PAID"; linked: Linked | null; candidates: Candidate[];
  can: { edit: boolean; create: boolean; remove: boolean };
}) {
  const router = useRouter();
  const [msg, setMsg] = useState<TState>({});
  const [busy, setBusy] = useState("");
  const [pct, setPct] = useState(0);
  const inv = useRef<HTMLInputElement>(null);
  const pay = useRef<HTMLInputElement>(null);

  async function run(label: string, fn: () => Promise<TState>) {
    setBusy(label); setMsg({});
    try { const r = await fn(); setMsg(r); if (!r.error) router.refresh(); }
    catch (e) { setMsg({ error: e instanceof Error ? e.message : "Gagal." }); }
    finally { setBusy(""); }
  }

  async function upload(kind: "INVOICE" | "PAYMENT", list: FileList | null) {
    const file = list?.[0];
    const ref = kind === "INVOICE" ? inv : pay;
    if (!file || !linked) return;
    await run(kind, async () => {
      setPct(0);
      const up = await uploadOne(file, { area: "CPJ", docType: kind === "PAYMENT" ? "Bukti Transfer" : "Invoice", folder: { number: linked.number, date: linked.date, item: linked.item } }, setPct);
      if (!up.folderLink) return { error: "Google Drive tidak mengembalikan folder. Coba lagi." };
      const fin = await postJson<{ link: string }>("/api/drive/finish", { fileId: up.fileId });
      return attachFile(id, kind, fin.link, up.folderLink);
    });
    if (ref.current) ref.current.value = "";
  }

  return (
    <div className="space-y-6">
      <section className="rounded-lg border border-line bg-surface p-5">
        <h2 className="mb-3 text-xl font-bold">Baris CPJ yang membayar tagihan ini</h2>
        {linked ? (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-lg"><b>{linked.number}</b> · {linked.item} <span className="text-muted">({tgl(linked.date)})</span></p>
            <div className="flex gap-2">
              {can.edit && <button type="button" className={btn} disabled={Boolean(busy)} onClick={() => run("unlink", () => unlinkInvoice(id))}>Lepas tautan</button>}
            </div>
          </div>
        ) : candidates.length === 0 ? (
          <p className="text-muted">Belum ada baris CPJ yang cocok (nomor PR dan jumlah yang sama). Pastikan nomor PR dan jumlah benar, atau buat baris CPJ-nya dulu.</p>
        ) : (
          <>
            <p className="mb-3 text-muted">Kandidat baris CPJ. Yang cocok lewat nomor PR dan jumlah ada di atas.</p>
            <ul className="divide-y divide-line">
              {candidates.map((c) => (
                <li key={`${c.journal_id}-${c.line_no}`} className="flex flex-wrap items-center justify-between gap-3 py-3">
                  <div>
                    <p className="font-semibold">{c.doc_number} · baris {c.line_no} · {c.description}</p>
                    <p className="text-sm text-muted">{tgl(c.journal_date)} · {rp(c.amount)} · {c.via === "PR" ? "cocok lewat nomor PR" : "cocok lewat jumlah saja"}{c.taken > 0 ? ` · sudah dipakai ${c.taken} tagihan lain` : ""}</p>
                  </div>
                  {can.edit && <button type="button" className={btn} disabled={Boolean(busy)} onClick={() => run("link", () => linkInvoice(id, c.journal_id, c.line_no))}>Tautkan</button>}
                </li>
              ))}
            </ul>
          </>
        )}
      </section>

      <section className="rounded-lg border border-line bg-surface p-5">
        <h2 className="mb-1 text-xl font-bold">Berkas</h2>
        <p className="mb-4 text-muted">{linked ? "Berkas disimpan di Google Drive, folder item CPJ di atas. Bukti pembayaran yang diunggah otomatis melunasi tagihan dan mengisi Bukti Transfer CPJ." : "Tautkan ke baris CPJ dulu supaya berkas masuk ke folder yang benar."}</p>
        <div className="flex flex-wrap gap-3">
          {(can.edit || can.create) && (
            <>
              <input ref={inv} type="file" accept={ACCEPT} className="sr-only" tabIndex={-1} aria-hidden onChange={(e) => upload("INVOICE", e.target.files)} />
              <button type="button" className={btn} disabled={!linked || Boolean(busy)} onClick={() => inv.current?.click()}>{busy === "INVOICE" ? `Mengunggah ${pct}%` : "Unggah invoice"}</button>
            </>
          )}
          {can.edit && (
            <>
              <input ref={pay} type="file" accept={ACCEPT} className="sr-only" tabIndex={-1} aria-hidden onChange={(e) => upload("PAYMENT", e.target.files)} />
              <button type="button" className={primary} disabled={!linked || Boolean(busy)} onClick={() => pay.current?.click()}>{busy === "PAYMENT" ? `Mengunggah ${pct}%` : status === "PAID" ? "Ganti bukti pembayaran" : "Unggah bukti pembayaran"}</button>
            </>
          )}
          {can.edit && status === "PAID" && <button type="button" className={btn} disabled={Boolean(busy)} onClick={() => { if (confirm("Kembalikan tagihan ke belum dibayar? Tautan bukti dilepas; berkas di Google Drive tidak dihapus.")) run("reopen", () => reopenInvoice(id)); }}>Tandai belum dibayar</button>}
          {can.remove && <button type="button" className="rounded-md border-2 border-danger px-4 py-2 font-semibold text-danger hover:bg-danger-bg disabled:opacity-60" disabled={Boolean(busy)} onClick={() => { if (confirm("Hapus tagihan ini dari daftar?")) run("delete", () => deleteInvoice(id)); }}>Hapus</button>}
        </div>
        {msg.error && <p role="alert" className="mt-3 rounded-md bg-danger-bg px-3 py-2 text-danger">{msg.error}</p>}
        {msg.ok && <p role="status" className="mt-3 rounded-md bg-warn-bg px-3 py-2">{msg.ok}</p>}
      </section>
    </div>
  );
}
