-- Pengujian migrasi 0045: Tagihan Supplier, pencocokan ke baris CPJ lewat PR + nominal, unggah bukti menandai PAID dan mengisi folder bukti CPJ.
\set ON_ERROR_STOP on
create function pg_temp.u(p text) returns void language plpgsql as $$
begin reset role; perform set_config('request.jwt.claim.sub', p, true); set local role authenticated; end $$;
create function pg_temp.err(p_sql text) returns text language plpgsql as $$
begin execute p_sql; return null; exception when others then return sqlstate; end $$;
do $$
declare
  own constant text := '00000000-0000-0000-0000-000000000001';
  mkt constant text := '00000000-0000-0000-0000-000000000002';
  pur constant text := '00000000-0000-0000-0000-000000000003';
  acc constant text := '00000000-0000-0000-0000-000000000004';
  v_pr uuid; v_item uuid; v_item2 uuid; v_j uuid; v_s uuid; v_s2 uuid; v_s3 uuid; v_n integer; r record;
  ff constant text := 'https://drive.google.com/file/d/1AbCdEfGhIjKlMnOp/view';
  fd constant text := 'https://drive.google.com/drive/folders/1AbCdEfGhIjKlMn';
begin
  delete from public.user_permission_overrides;
  reset role;
  insert into public.purchase_requests (doc_number, requester_id, reason, status) values ('PR-001-XII-26', own::uuid, 'rumput', 'OPEN') returning id into v_pr;
  insert into public.pr_items (pr_id, line_no, item_name, qty, unit, estimated_price, requester_id, status) values (v_pr, 1, 'Rumput Prio', 1, 'trip', 1937000, own::uuid, 'APPROVED') returning id into v_item;
  insert into public.pr_items (pr_id, line_no, item_name, qty, unit, estimated_price, requester_id, status) values (v_pr, 2, 'Rumput Prio 2', 1, 'trip', 2120000, own::uuid, 'APPROVED') returning id into v_item2;
  perform pg_temp.u(acc);
  v_j := public.save_doc('JCP', null, jsonb_build_object('journal_date', '2026-12-07'),
    jsonb_build_object('lines', jsonb_build_array(
      jsonb_build_object('trans_date','2026-12-07','ac','OPR','code','BP','description','Rumput Prio 04/IX','price',1937000,'qty',1,'unit','trip','pr_item_id',v_item),
      jsonb_build_object('trans_date','2026-12-07','ac','OPR','code','BP','description','Rumput Prio 05/IX','price',2120000,'qty',1,'unit','trip','pr_item_id',v_item2),
      jsonb_build_object('trans_date','2026-12-08','ac','OPR','code','BO','description','Bensin','price',30000,'qty',1,'unit','pcs'))));

  -- simpan tagihan: validasi
  v_s := public.supplier_invoice_save(null, jsonb_build_object('ac','OPR','supplier_name','RUMPUT PRIO','bank','MANDIRI','account_no','1330027887280',
    'account_name','Riane Aulia','invoice_no','04/IX/AP/2026','pr_number','pr-001-xii-26','invoice_date','2026-12-05','amount',1937000,'due_date','2026-12-12'));
  assert (select pr_number from public.supplier_invoices where id = v_s) = 'PR-001-XII-26', 'nomor PR dirapikan huruf besar';
  assert (select status from public.supplier_invoices where id = v_s) = 'UNPAID', 'baru = UNPAID';
  assert pg_temp.err($q$select public.supplier_invoice_save(null, '{"ac":"OPR","supplier_name":"","amount":1}'::jsonb)$q$) = '22023', 'nama wajib';
  assert pg_temp.err($q$select public.supplier_invoice_save(null, '{"ac":"XX","supplier_name":"a","amount":1}'::jsonb)$q$) = '22023', 'A/C tidak valid';
  assert pg_temp.err($q$select public.supplier_invoice_save(null, '{"ac":"OPR","supplier_name":"a","amount":-5}'::jsonb)$q$) = '22023', 'jumlah negatif';
  assert pg_temp.err($q$select public.supplier_invoice_save(null, '{"ac":"OPR","supplier_name":"a","amount":5,"pr_number":"PR-1"}'::jsonb)$q$) = '22023', 'format PR';

  -- kandidat lewat PR + nominal: tepat satu (1.937.000), baris 2 beda nominal
  select count(*) into v_n from public.supplier_invoice_candidates(v_s);
  assert v_n = 1, 'satu kandidat lewat PR';
  select * into r from public.supplier_invoice_candidates(v_s);
  assert r.via = 'PR' and r.line_no = 1 and r.doc_number = (select doc_number from public.cash_journals where id = v_j), 'kandidat benar';

  -- unggah sebelum tertaut ditolak
  assert pg_temp.err(format('select public.supplier_invoice_attach(%L, ''PAYMENT'', %L, %L)', v_s, ff, fd)) = '55000', 'harus tertaut dulu';
  perform public.supplier_invoice_link(v_s, v_j, 1);
  -- tautan Drive asing ditolak
  assert pg_temp.err(format('select public.supplier_invoice_attach(%L, ''PAYMENT'', ''https://evil.example/a'', %L)', v_s, fd)) = '22023', 'tautan berkas asing ditolak';
  -- bukti pembayaran: PAID + folder bukti CPJ terisi
  perform public.supplier_invoice_attach(v_s, 'PAYMENT', ff, fd);
  select * into r from public.supplier_invoices where id = v_s;
  assert r.status = 'PAID' and r.paid_at is not null and r.pay_proof_link = ff, 'PAID setelah bukti diunggah';
  assert (select proof from public.cash_journal_lines where journal_id = v_j and line_no = 1) = fd, 'folder bukti CPJ terisi';
  -- jumlah tidak boleh berubah setelah dibayar dan tertaut
  assert pg_temp.err(format('select public.supplier_invoice_save(%L, ''{"ac":"OPR","supplier_name":"RUMPUT PRIO","amount":1}''::jsonb)', v_s)) = '55000', 'jumlah terkunci';
  -- buka lagi
  perform public.supplier_invoice_reopen(v_s);
  assert (select status from public.supplier_invoices where id = v_s) = 'UNPAID' and (select pay_proof_link from public.supplier_invoices where id = v_s) is null, 'dibuka lagi';

  -- fallback nominal (tanpa PR): Bensin 30.000
  v_s2 := public.supplier_invoice_save(null, jsonb_build_object('ac','OPR','supplier_name','POM','invoice_date','2026-12-08','amount',30000));
  select * into r from public.supplier_invoice_candidates(v_s2);
  assert r.via = 'NOMINAL' and r.description = 'Bensin', 'kandidat lewat nominal';

  -- autolink: hanya yang tepat satu kandidat lewat PR dan belum dipakai tagihan lain
  reset role;
  v_s3 := (select id from public.supplier_invoices where id = v_s2);
  update public.supplier_invoices set cpj_journal_id = null, cpj_line_no = null where id = v_s;
  update public.supplier_invoices set pr_number = 'PR-001-XII-26' where id = v_s;
  assert public.supplier_invoice_autolink_all() = 1, 'autolink menautkan satu tagihan';
  assert (select cpj_line_no from public.supplier_invoices where id = v_s) = 1, 'autolink ke baris 1';

  -- izin: Marketing tidak boleh melihat; Purchasing boleh lihat dan buat, tidak boleh tautkan/bayar
  perform pg_temp.u(mkt);
  assert (select count(*) from public.supplier_invoices) = 0, 'marketing tidak melihat tagihan';
  perform pg_temp.u(pur);
  assert (select count(*) from public.supplier_invoices) = 2, 'purchasing melihat';
  assert public.supplier_invoice_save(null, jsonb_build_object('ac','TOKO','supplier_name','Yakult','amount',92100)) is not null, 'purchasing boleh membuat';
  assert pg_temp.err(format('select public.supplier_invoice_link(%L, %L, 2)', v_s2, v_j)) = '42501', 'purchasing tidak boleh menautkan';
  assert pg_temp.err(format('select public.supplier_invoice_attach(%L, ''PAYMENT'', %L, %L)', v_s, ff, fd)) = '42501', 'purchasing tidak boleh menandai bayar';
  assert pg_temp.err(format('select public.supplier_invoice_delete(%L)', v_s)) = '42501', 'purchasing tidak boleh menghapus';

  reset role;
  delete from public.supplier_invoices;
  delete from public.cash_journal_lines where journal_id = v_j;
  delete from public.cash_journals where id = v_j;
end $$;
