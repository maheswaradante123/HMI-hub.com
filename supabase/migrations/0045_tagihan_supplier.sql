-- HMI Hub - Tagihan Supplier (pengganti sheet "NoA Supplier"): daftar tagihan/invoice supplier beserta rekening tujuan,
-- nomor PR, jatuh tempo, status Paid/UnPaid, dan berkas invoice serta bukti pembayaran di Google Drive.
-- Tagihan ditautkan ke SATU baris CPJ (otomatis lewat nomor PR + nominal). Bukti pembayaran yang diunggah menandai tagihan PAID
-- dan folder buktinya tercatat di baris CPJ itu, sehingga Bukti Transfer CPJ terisi tanpa input ganda.

insert into public.permissions (module, action)
select 'supplier_invoice', a.action
from unnest(array['view','create','edit','delete','export']) as a(action)
on conflict (module, action) do nothing;

create or replace function pg_temp.g(p_role text, p_module text, p_actions text[]) returns void language sql as $f$
  insert into public.role_permissions (role_id, permission_id) select r.id, p.id from public.roles r, public.permissions p
   where r.code = p_role and p.module = p_module and p.action = any(p_actions) on conflict do nothing;
$f$;
select pg_temp.g('ACCOUNTING', 'supplier_invoice', '{view,create,edit,delete,export}');
select pg_temp.g('PURCHASING', 'supplier_invoice', '{view,create}');

create table public.supplier_invoices (
  id            uuid primary key default gen_random_uuid(),
  legacy_no     integer,                                   -- kolom "No" di sheet lama
  ac            text not null default 'OPR' check (ac in ('OPR','RT','MKT','TOKO')),
  supplier_name text not null check (btrim(supplier_name) <> ''),
  supplier_code text,
  bank          text,
  account_no    text,
  account_name  text,
  invoice_no    text,
  pr_number     text,                                      -- nomor lembar PR, mis. PR-002-X-26
  invoice_date  date,
  amount        numeric(18,2) not null check (amount >= 0),
  due_date      date,
  status        text not null default 'UNPAID' check (status in ('UNPAID','PAID')),
  paid_at       date,
  aop_ref       text,                                      -- isi kolom AoP di sheet lama (nama berkas bukti)
  inv_ref       text,                                      -- isi kolom INV di sheet lama
  note          text,
  cpj_journal_id uuid references public.cash_journals(id),
  cpj_line_no    integer,
  invoice_link  text,                                      -- berkas invoice di Google Drive
  pay_proof_link text,                                     -- berkas bukti pembayaran di Google Drive
  created_at timestamptz not null default now(), created_by uuid references auth.users(id),
  updated_at timestamptz not null default now(), updated_by uuid references auth.users(id),
  deleted_at timestamptz,
  constraint supplier_invoices_cpj_pair check ((cpj_journal_id is null) = (cpj_line_no is null)),
  constraint supplier_invoices_paid_has_date check (status <> 'PAID' or paid_at is not null)
);
create index supplier_invoices_status_idx on public.supplier_invoices(status) where deleted_at is null;
create index supplier_invoices_pr_idx on public.supplier_invoices(pr_number);
create index supplier_invoices_cpj_idx on public.supplier_invoices(cpj_journal_id);

create trigger supplier_invoices_actor before insert or update on public.supplier_invoices
  for each row execute function public.set_actor_columns();
create trigger supplier_invoices_audit after insert or update or delete on public.supplier_invoices
  for each row execute function public.audit_row_change();
alter table public.supplier_invoices enable row level security;
create policy supplier_invoices_select on public.supplier_invoices for select to authenticated
  using (deleted_at is null and public.has_permission('supplier_invoice', 'view'));
grant select on public.supplier_invoices to authenticated;

-- ---------------------------------------------------------------
-- Pencocokan baris CPJ untuk satu tagihan (internal, tanpa pemeriksaan izin)
-- 1) lewat nomor PR + nominal sama; 2) bila tidak ada, nominal sama pada jurnal 30 hari sebelum sampai 60 hari sesudah tanggal invoice.
-- Nominal baris = realisasi bila sudah diisi, kalau belum = rencana.
-- ---------------------------------------------------------------
create or replace function public.supplier_invoice_match(p_id uuid)
returns table (journal_id uuid, doc_number text, journal_date date, journal_status text, line_no integer,
               description text, amount numeric, proof text, via text, taken integer)
language plpgsql stable security definer set search_path = public as $$
declare v public.supplier_invoices%rowtype; v_n integer;
begin
  select * into v from public.supplier_invoices where id = p_id and deleted_at is null;
  if not found then return; end if;
  if nullif(btrim(coalesce(v.pr_number, '')), '') is not null then
    return query
      select j.id, j.doc_number, j.journal_date, j.status, l.line_no, l.description,
             coalesce(l.real_price * l.real_qty, l.price * l.qty)::numeric, l.proof, 'PR'::text,
             (select count(*)::integer from public.supplier_invoices s
               where s.deleted_at is null and s.id <> v.id and s.cpj_journal_id = j.id and s.cpj_line_no = l.line_no)
        from public.cash_journal_lines l
        join public.cash_journals j on j.id = l.journal_id and j.deleted_at is null and j.status <> 'VOID'
        join public.pr_items i on i.id = l.pr_item_id
        join public.purchase_requests p on p.id = i.pr_id
       where upper(btrim(p.doc_number)) = upper(btrim(v.pr_number))
         and l.flag <> 'REJECTED'
         and (round(coalesce(l.real_price * l.real_qty, l.price * l.qty), 0) = round(v.amount, 0)
              or round(l.price * l.qty, 0) = round(v.amount, 0))
       order by j.journal_date, l.line_no;
    get diagnostics v_n = row_count;
    if v_n > 0 then return; end if;
  end if;
  return query
    select j.id, j.doc_number, j.journal_date, j.status, l.line_no, l.description,
           coalesce(l.real_price * l.real_qty, l.price * l.qty)::numeric, l.proof, 'NOMINAL'::text,
           (select count(*)::integer from public.supplier_invoices s
             where s.deleted_at is null and s.id <> v.id and s.cpj_journal_id = j.id and s.cpj_line_no = l.line_no)
      from public.cash_journal_lines l
      join public.cash_journals j on j.id = l.journal_id and j.deleted_at is null and j.status <> 'VOID'
     where l.flag <> 'REJECTED'
       and (round(coalesce(l.real_price * l.real_qty, l.price * l.qty), 0) = round(v.amount, 0)
            or round(l.price * l.qty, 0) = round(v.amount, 0))
       and (v.invoice_date is null or j.journal_date between v.invoice_date - 30 and v.invoice_date + 60)
     order by j.journal_date, l.line_no
     limit 15;
end $$;
revoke all on function public.supplier_invoice_match(uuid) from public, anon, authenticated;

-- Versi untuk aplikasi: hanya yang punya izin lihat.
create or replace function public.supplier_invoice_candidates(p_id uuid)
returns table (journal_id uuid, doc_number text, journal_date date, journal_status text, line_no integer,
               description text, amount numeric, proof text, via text, taken integer)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.has_permission('supplier_invoice', 'view') then
    raise exception 'Anda tidak memiliki izin melihat tagihan supplier' using errcode = '42501';
  end if;
  return query select * from public.supplier_invoice_match(p_id);
end $$;
revoke all on function public.supplier_invoice_candidates(uuid) from public, anon;
grant execute on function public.supplier_invoice_candidates(uuid) to authenticated;

-- ---------------------------------------------------------------
-- Simpan tagihan (baru atau ubah)
-- ---------------------------------------------------------------
create or replace function public.supplier_invoice_save(p_id uuid, p jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_id   uuid := p_id;
  v_old  public.supplier_invoices%rowtype;
  v_amt  numeric;
  v_ac   text := upper(btrim(coalesce(p->>'ac', '')));
  v_name text := btrim(coalesce(p->>'supplier_name', ''));
  v_pr   text := nullif(upper(btrim(coalesce(p->>'pr_number', ''))), '');
  v_inv_d date; v_due date;
begin
  if p_id is null then
    if not public.has_permission('supplier_invoice', 'create') then
      raise exception 'Anda tidak memiliki izin membuat tagihan supplier' using errcode = '42501';
    end if;
  elsif not public.has_permission('supplier_invoice', 'edit') then
    raise exception 'Anda tidak memiliki izin mengubah tagihan supplier' using errcode = '42501';
  end if;
  if v_name = '' then raise exception 'Nama supplier wajib diisi' using errcode = '22023'; end if;
  if v_ac not in ('OPR','RT','MKT','TOKO') then raise exception 'A/C harus OPR, RT, MKT, atau TOKO' using errcode = '22023'; end if;
  begin v_amt := (p->>'amount')::numeric; exception when others then v_amt := null; end;
  if v_amt is null or v_amt < 0 then raise exception 'Jumlah tagihan harus berupa angka Rupiah, 0 atau lebih' using errcode = '22023'; end if;
  if v_pr is not null and v_pr !~ '^PR-[0-9]{3}-[IVX]+-[0-9]{2}$' then
    raise exception 'Nomor PR harus berbentuk PR-002-X-26' using errcode = '22023';
  end if;
  begin v_inv_d := nullif(p->>'invoice_date', '')::date; exception when others then raise exception 'Tanggal invoice tidak valid' using errcode = '22023'; end;
  begin v_due   := nullif(p->>'due_date', '')::date;     exception when others then raise exception 'Jatuh tempo tidak valid' using errcode = '22023'; end;

  if p_id is null then
    insert into public.supplier_invoices (ac, supplier_name, supplier_code, bank, account_no, account_name, invoice_no, pr_number,
                                          invoice_date, amount, due_date, note)
    values (v_ac, v_name, nullif(btrim(coalesce(p->>'supplier_code','')), ''), nullif(btrim(coalesce(p->>'bank','')), ''),
            nullif(btrim(coalesce(p->>'account_no','')), ''), nullif(btrim(coalesce(p->>'account_name','')), ''),
            nullif(btrim(coalesce(p->>'invoice_no','')), ''), v_pr, v_inv_d, v_amt, v_due, nullif(btrim(coalesce(p->>'note','')), ''))
    returning id into v_id;
  else
    select * into v_old from public.supplier_invoices where id = p_id and deleted_at is null for update;
    if not found then raise exception 'Tagihan tidak ditemukan' using errcode = 'P0002'; end if;
    if v_old.status = 'PAID' and v_old.cpj_journal_id is not null and round(v_old.amount, 2) <> round(v_amt, 2) then
      raise exception 'Jumlah tagihan yang sudah dibayar dan tertaut ke CPJ tidak bisa diubah' using errcode = '55000';
    end if;
    update public.supplier_invoices set
      ac = v_ac, supplier_name = v_name, supplier_code = nullif(btrim(coalesce(p->>'supplier_code','')), ''),
      bank = nullif(btrim(coalesce(p->>'bank','')), ''), account_no = nullif(btrim(coalesce(p->>'account_no','')), ''),
      account_name = nullif(btrim(coalesce(p->>'account_name','')), ''), invoice_no = nullif(btrim(coalesce(p->>'invoice_no','')), ''),
      pr_number = v_pr, invoice_date = v_inv_d, amount = v_amt, due_date = v_due, note = nullif(btrim(coalesce(p->>'note','')), '')
     where id = p_id;
  end if;
  return v_id;
end $$;
revoke all on function public.supplier_invoice_save(uuid, jsonb) from public, anon;
grant execute on function public.supplier_invoice_save(uuid, jsonb) to authenticated;

-- ---------------------------------------------------------------
-- Tautkan ke baris CPJ
-- ---------------------------------------------------------------
create or replace function public.supplier_invoice_link(p_id uuid, p_journal uuid, p_line integer) returns void
language plpgsql security definer set search_path = public as $$
declare v_status text;
begin
  if not public.has_permission('supplier_invoice', 'edit') then
    raise exception 'Anda tidak memiliki izin menautkan tagihan ke CPJ' using errcode = '42501';
  end if;
  perform 1 from public.supplier_invoices where id = p_id and deleted_at is null for update;
  if not found then raise exception 'Tagihan tidak ditemukan' using errcode = 'P0002'; end if;
  select status into v_status from public.cash_journals where id = p_journal and deleted_at is null;
  if v_status is null then raise exception 'Jurnal CPJ tidak ditemukan' using errcode = 'P0002'; end if;
  if v_status = 'VOID' then raise exception 'Jurnal CPJ ini sudah dibatalkan' using errcode = '55000'; end if;
  perform 1 from public.cash_journal_lines where journal_id = p_journal and line_no = p_line;
  if not found then raise exception 'Baris CPJ tidak ditemukan' using errcode = 'P0002'; end if;
  update public.supplier_invoices set cpj_journal_id = p_journal, cpj_line_no = p_line where id = p_id;
end $$;
revoke all on function public.supplier_invoice_link(uuid, uuid, integer) from public, anon;
grant execute on function public.supplier_invoice_link(uuid, uuid, integer) to authenticated;

create or replace function public.supplier_invoice_unlink(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.has_permission('supplier_invoice', 'edit') then
    raise exception 'Anda tidak memiliki izin melepas tautan CPJ' using errcode = '42501';
  end if;
  update public.supplier_invoices set cpj_journal_id = null, cpj_line_no = null where id = p_id and deleted_at is null;
end $$;
revoke all on function public.supplier_invoice_unlink(uuid) from public, anon;
grant execute on function public.supplier_invoice_unlink(uuid) to authenticated;

-- ---------------------------------------------------------------
-- Catat berkas yang sudah terunggah ke Drive.
--   INVOICE : menyimpan tautan berkas invoice.
--   PAYMENT : menyimpan tautan bukti pembayaran, menandai tagihan PAID, dan mengisi folder bukti baris CPJ (bila masih kosong).
-- Keduanya butuh tagihan sudah tertaut ke baris CPJ (berkas disimpan di folder item CPJ itu).
-- ---------------------------------------------------------------
create or replace function public.supplier_invoice_attach(p_id uuid, p_kind text, p_file text, p_folder text) returns void
language plpgsql security definer set search_path = public as $$
declare
  v   public.supplier_invoices%rowtype;
  j   public.cash_journals%rowtype;
  v_cur text;
  c_file   constant text := '^https://drive\.google\.com/(file/d/[A-Za-z0-9_-]{10,}.*|open\?id=[A-Za-z0-9_-]{10,}.*)$';
  c_folder constant text := '^https://drive\.google\.com/drive/folders/[A-Za-z0-9_-]{10,}$';
begin
  if p_kind not in ('INVOICE','PAYMENT') then raise exception 'Jenis berkas tidak dikenal' using errcode = '22023'; end if;
  if not (public.has_permission('supplier_invoice', 'edit') or (p_kind = 'INVOICE' and public.has_permission('supplier_invoice', 'create'))) then
    raise exception 'Anda tidak memiliki izin mengunggah berkas tagihan ini' using errcode = '42501';
  end if;
  if coalesce(p_file, '') !~ c_file then raise exception 'Tautan berkas Google Drive tidak valid' using errcode = '22023'; end if;
  if coalesce(p_folder, '') !~ c_folder then raise exception 'Tautan folder Google Drive tidak valid' using errcode = '22023'; end if;
  select * into v from public.supplier_invoices where id = p_id and deleted_at is null for update;
  if not found then raise exception 'Tagihan tidak ditemukan' using errcode = 'P0002'; end if;
  if v.cpj_journal_id is null then raise exception 'Tautkan tagihan ke baris CPJ dulu sebelum mengunggah berkas' using errcode = '55000'; end if;
  select * into j from public.cash_journals where id = v.cpj_journal_id and deleted_at is null;
  if not found or j.status = 'VOID' then raise exception 'Jurnal CPJ yang tertaut sudah dibatalkan atau tidak ada' using errcode = '55000'; end if;

  select proof into v_cur from public.cash_journal_lines where journal_id = v.cpj_journal_id and line_no = v.cpj_line_no for update;
  if v_cur is null or btrim(v_cur) = '' then
    update public.cash_journal_lines set proof = p_folder where journal_id = v.cpj_journal_id and line_no = v.cpj_line_no;
  end if;
  if p_kind = 'INVOICE' then
    update public.supplier_invoices set invoice_link = p_file where id = p_id;
  else
    update public.supplier_invoices
       set pay_proof_link = p_file, status = 'PAID',
           paid_at = coalesce(paid_at, j.realized_on, (now() at time zone 'Asia/Jakarta')::date)
     where id = p_id;
  end if;
end $$;
revoke all on function public.supplier_invoice_attach(uuid, text, text, text) from public, anon;
grant execute on function public.supplier_invoice_attach(uuid, text, text, text) to authenticated;

-- Tandai belum dibayar lagi (salah unggah): bukti pembayaran dilepas, berkas di Drive tidak dihapus.
create or replace function public.supplier_invoice_reopen(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.has_permission('supplier_invoice', 'edit') then
    raise exception 'Anda tidak memiliki izin mengubah status tagihan' using errcode = '42501';
  end if;
  update public.supplier_invoices set status = 'UNPAID', paid_at = null, pay_proof_link = null where id = p_id and deleted_at is null;
end $$;
revoke all on function public.supplier_invoice_reopen(uuid) from public, anon;
grant execute on function public.supplier_invoice_reopen(uuid) to authenticated;

create or replace function public.supplier_invoice_delete(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.has_permission('supplier_invoice', 'delete') then
    raise exception 'Anda tidak memiliki izin menghapus tagihan supplier' using errcode = '42501';
  end if;
  update public.supplier_invoices set deleted_at = now() where id = p_id and deleted_at is null;
end $$;
revoke all on function public.supplier_invoice_delete(uuid) from public, anon;
grant execute on function public.supplier_invoice_delete(uuid) to authenticated;

-- ---------------------------------------------------------------
-- Tautkan otomatis semua tagihan yang belum tertaut bila kandidat lewat NOMOR PR tepat satu (dipakai skrip impor, bukan aplikasi)
-- ---------------------------------------------------------------
create or replace function public.supplier_invoice_autolink_all() returns integer
language plpgsql security definer set search_path = public as $$
declare r record; m record; n integer := 0; c integer;
begin
  for r in select id from public.supplier_invoices where deleted_at is null and cpj_journal_id is null and nullif(btrim(coalesce(pr_number,'')), '') is not null loop
    select count(*) into c from public.supplier_invoice_match(r.id) x where x.via = 'PR' and x.taken = 0;
    if c = 1 then
      select * into m from public.supplier_invoice_match(r.id) x where x.via = 'PR' and x.taken = 0;
      update public.supplier_invoices set cpj_journal_id = m.journal_id, cpj_line_no = m.line_no where id = r.id;
      n := n + 1;
    end if;
  end loop;
  return n;
end $$;
revoke all on function public.supplier_invoice_autolink_all() from public, anon, authenticated;
