-- Pengujian migrasi 0044: Marketing dan Purchasing boleh melihat CPJ dan mengunggah dokumen, tanpa hak mengubah isi jurnal.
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
  pro constant text := '00000000-0000-0000-0000-000000000005';
  v_j uuid; v_r text;
  f1 constant text := 'https://drive.google.com/drive/folders/1AbCdEfGhIjKlMn';
  f2 constant text := 'https://drive.google.com/drive/folders/ZzYyXxWwVvUuTt';
begin
  delete from public.user_permission_overrides;
  perform pg_temp.u(acc);
  v_j := public.save_doc('JCP', null, jsonb_build_object('journal_date', '2026-12-07'),
    jsonb_build_object('lines', jsonb_build_array(
      jsonb_build_object('trans_date','2026-12-07','ac','OPR','code','BP','description','Rumput','price',1000000,'qty',1,'unit','ikat'),
      jsonb_build_object('trans_date','2026-12-07','ac','OPR','code','BO','description','Bensin','price',30000,'qty',1,'unit','pcs'))));

  -- Marketing dan Purchasing: boleh melihat jurnal
  perform pg_temp.u(mkt);
  assert (select count(*) from public.cash_journals where id = v_j) = 1, 'marketing melihat CPJ';
  perform pg_temp.u(pur);
  assert (select count(*) from public.cash_journals where id = v_j) = 1, 'purchasing melihat CPJ';
  -- produksi tidak punya hak apa pun
  perform pg_temp.u(pro);
  assert pg_temp.err(format('select public.jcp_attach_proof(%L, 1, %L)', v_j, f1)) = '42501', 'produksi tidak boleh unggah';

  -- Marketing: boleh mengisi folder bukti pada baris yang masih kosong
  perform pg_temp.u(mkt);
  v_r := public.jcp_attach_proof(v_j, 1, f1);
  assert v_r = f1, 'folder bukti tercatat';
  assert (select proof from public.cash_journal_lines where journal_id = v_j and line_no = 1) = f1, 'proof tersimpan';
  -- tidak menimpa tautan yang sudah ada
  perform pg_temp.u(pur);
  assert public.jcp_attach_proof(v_j, 1, f2) = f1, 'tautan lama tidak ditimpa';
  assert (select proof from public.cash_journal_lines where journal_id = v_j and line_no = 1) = f1, 'proof tetap';
  -- tautan bukan folder Drive ditolak
  assert pg_temp.err(format('select public.jcp_attach_proof(%L, 2, %L)', v_j, 'https://evil.example/x')) = '22023', 'tautan asing ditolak';
  assert pg_temp.err(format('select public.jcp_attach_proof(%L, 9, %L)', v_j, f2)) = 'P0002', 'baris tidak ada';

  -- Tidak bisa mengubah apa pun selain itu
  perform pg_temp.u(mkt);
  assert pg_temp.err(format('select public.jcp_update_docs(%L, ''[{"line_no":2,"proof":"x"}]''::jsonb)', v_j)) = '42501', 'marketing tidak boleh jcp_update_docs';
  assert pg_temp.err(format('select public.save_doc(''JCP'', %L, ''{}''::jsonb, ''{"lines":[]}''::jsonb)', v_j)) is not null, 'marketing tidak boleh mengubah jurnal';
  perform pg_temp.err(format('update public.cash_journal_lines set price = 1 where journal_id = %L', v_j));
  assert pg_temp.err(format('select public.doc_change_status(''JCP'', %L, ''VOID'')', v_j)) is not null, 'marketing tidak boleh membatalkan';
  assert (select price from public.cash_journal_lines where journal_id = v_j and line_no = 1) = 1000000, 'nominal tetap';

  reset role;
  delete from public.cash_journal_lines where journal_id = v_j;
  delete from public.cash_journals where id = v_j;
end $$;
