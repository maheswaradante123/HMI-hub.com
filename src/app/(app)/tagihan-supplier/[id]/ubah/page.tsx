import { notFound } from "next/navigation";
import { requireSession } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { Forbidden } from "@/components/forbidden";
import { InvoiceForm } from "@/components/tagihan/invoice-form";
import type { Invoice } from "@/lib/tagihan";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function TagihanUbah({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const session = await requireSession();
  if (!session.can("supplier_invoice", "edit")) return <Forbidden roleName={session.roleName} what="mengubah tagihan supplier" />;
  const supabase = await createClient();
  const { data } = await supabase.from("supplier_invoices").select("*").eq("id", id).is("deleted_at", null).maybeSingle();
  if (!data) notFound();
  const inv = { ...(data as unknown as Invoice), amount: Number((data as { amount: number }).amount) };
  return (
    <div>
      <h1 className="text-3xl font-bold">Ubah tagihan {inv.supplier_name}</h1>
      <div className="mt-6"><InvoiceForm invoice={inv} cancelHref={`/tagihan-supplier/${id}`} /></div>
    </div>
  );
}
