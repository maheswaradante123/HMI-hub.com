-- HMI Hub - CPJ: Marketing dan Purchasing boleh MELIHAT jurnal dan MENGUNGGAH dokumen pendukung, tanpa hak mengubah isi jurnal.
-- Izin baru "cpj_docs" (Unggah dokumen CPJ). Orang yang hanya punya izin ini tidak bisa mengubah nominal, deskripsi, status, atau menghapus.
-- Satu-satunya perubahan yang diizinkan: mengisi tautan folder bukti pada baris yang kolom Buktinya masih kosong.

insert into public.permissions (module, action)
select 'cpj_docs', 'create'
on conflict (module, action) do nothing;

create or replace function pg_temp.g(p_role text, p_module text, p_actions text[]) returns void language sql as $f$
  insert into public.role_permissions (role_id, permission_id) select r.id, p.id from public.roles r, public.permissions p
   where r.code = p_role and p.module = p_module and p.action = any(p_actions) on conflict do nothing;
$f$;
select pg_temp.g('MARKETING',  'cpj_journal', '{view}');
select pg_temp.g('PURCHASING', 'cpj_journal', '{view}');
select pg_temp.g('MARKETING',  'cpj_docs',    '{create}');
select pg_temp.g('PURCHASING', 'cpj_docs',    '{create}');
select pg_temp.g('ACCOUNTING', 'cpj_docs',    '{create}');

-- Mengisi tautan folder bukti satu baris. Tidak pernah menimpa tautan yang sudah ada, dan tidak menyentuh kolom lain.
create or replace function public.jcp_attach_proof(p_id uuid, p_line_no integer, p_proof text) returns text
language plpgsql security definer set search_path = public as $$
declare
  v_status text;
  v_cur    text;
  v_proof  text := nullif(btrim(coalesce(p_proof, '')), '');
begin
  if not (public.has_permission('cpj_docs', 'create') or public.has_permission('cpj_journal', 'edit')) then
    raise exception 'Anda tidak memiliki izin untuk mengunggah dokumen CPJ' using errcode = '42501';
  end if;
  if v_proof is null or v_proof !~ '^https://drive\.google\.com/drive/folders/[A-Za-z0-9_-]{10,}$' then
    raise exception 'Tautan folder Google Drive tidak valid' using errcode = '22023';
  end if;
  select status into v_status from public.cash_journals where id = p_id and deleted_at is null;
  if v_status is null then raise exception 'Jurnal tidak ditemukan' using errcode = 'P0002'; end if;
  if v_status = 'VOID' then raise exception 'Jurnal yang dibatalkan tidak bisa diubah' using errcode = '55000'; end if;
  select proof into v_cur from public.cash_journal_lines where journal_id = p_id and line_no = p_line_no for update;
  if not found then raise exception 'Baris % tidak ditemukan', p_line_no using errcode = 'P0002'; end if;
  if v_cur is not null and btrim(v_cur) <> '' then
    return v_cur; -- sudah ada folder bukti; berkas baru masuk ke folder yang sama di Drive
  end if;
  update public.cash_journal_lines set proof = v_proof where journal_id = p_id and line_no = p_line_no;
  return v_proof;
end $$;
revoke all on function public.jcp_attach_proof(uuid, integer, text) from public, anon;
grant execute on function public.jcp_attach_proof(uuid, integer, text) to authenticated;
