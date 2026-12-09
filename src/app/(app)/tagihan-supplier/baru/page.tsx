import { requireSession } from "@/lib/auth";
import { Forbidden } from "@/components/forbidden";
import { InvoiceForm } from "@/components/tagihan/invoice-form";

export default async function TagihanBaru() {
  const session = await requireSession();
  if (!session.can("supplier_invoice", "create")) return <Forbidden roleName={session.roleName} what="membuat tagihan supplier" />;
  return (
    <div>
      <h1 className="text-3xl font-bold">Tagihan supplier baru</h1>
      <div className="mt-6"><InvoiceForm cancelHref="/tagihan-supplier" /></div>
    </div>
  );
}
