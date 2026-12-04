begin;

-- Keeps customer reassignment auditable without exposing the audit log through the Data API.
create table if not exists private.admin_carteira_cliente_eventos (
  id bigint generated always as identity primary key,
  cliente_id uuid not null,
  vendedor_anterior_id uuid,
  vendedor_novo_id uuid not null,
  alterado_por uuid not null,
  alterado_em timestamptz not null default now()
);
alter table private.admin_carteira_cliente_eventos enable row level security;

revoke all on table private.admin_carteira_cliente_eventos from public, anon, authenticated, service_role;

create or replace function private.admin_transferir_cliente_carteira_impl(
  p_cliente_id uuid,
  p_vendedor_novo_id uuid
) returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_vendedor_anterior_id uuid;
  v_vendedor_nome text;
begin
  if auth.uid() is null or not (select private.is_admin()) then
    raise exception 'Acesso restrito a ADMIN ativo.' using errcode = '42501';
  end if;
  if p_cliente_id is null or p_vendedor_novo_id is null then
    raise exception 'Selecione o cliente e o novo vendedor.' using errcode = '22023';
  end if;

  select c.vendedor_id into v_vendedor_anterior_id
  from public.clientes c
  where c.id = p_cliente_id and c.ativo
  for update;
  if not found then
    raise exception 'Cliente ativo não encontrado.' using errcode = 'P0002';
  end if;

  select v.nome into v_vendedor_nome
  from public.vendedores v
  where v.id = p_vendedor_novo_id and v.ativo
  for key share;
  if not found then
    raise exception 'O vendedor selecionado não existe ou está inativo.' using errcode = '22023';
  end if;

  if v_vendedor_anterior_id is distinct from p_vendedor_novo_id then
    update public.clientes set vendedor_id = p_vendedor_novo_id where id = p_cliente_id;
    insert into private.admin_carteira_cliente_eventos(
      cliente_id, vendedor_anterior_id, vendedor_novo_id, alterado_por
    ) values (p_cliente_id, v_vendedor_anterior_id, p_vendedor_novo_id, auth.uid());
  end if;

  return jsonb_build_object(
    'cliente_id', p_cliente_id,
    'vendedor_anterior_id', v_vendedor_anterior_id,
    'vendedor_novo_id', p_vendedor_novo_id,
    'vendedor_novo_nome', v_vendedor_nome,
    'alterado', v_vendedor_anterior_id is distinct from p_vendedor_novo_id
  );
end;
$$;

revoke all on function private.admin_transferir_cliente_carteira_impl(uuid, uuid) from public, anon, authenticated, service_role;
grant usage on schema private to authenticated;
grant execute on function private.admin_transferir_cliente_carteira_impl(uuid, uuid) to authenticated;

create or replace function public.admin_transferir_cliente_carteira(
  p_cliente_id uuid,
  p_vendedor_novo_id uuid
) returns jsonb
language sql
volatile
security invoker
set search_path = ''
as $$
  select private.admin_transferir_cliente_carteira_impl(p_cliente_id, p_vendedor_novo_id);
$$;

revoke all on function public.admin_transferir_cliente_carteira(uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function public.admin_transferir_cliente_carteira(uuid, uuid) to authenticated;

-- Search results include only stock currently available after portal reservations;
-- inbound forecasts are deliberately excluded.
create or replace function public.buscar_produtos_com_saldo_atual(p_termo text)
returns setof jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  select to_jsonb(p) || jsonb_build_object(
    'precos', (
      select coalesce(jsonb_agg(to_jsonb(pr)), '[]'::jsonb)
      from public.precos pr
      where pr.produto_id = p.id
    )
  )
  from public.produtos p
  where p.ativo
    and length(btrim(coalesce(p_termo, ''))) between 2 and 120
    and (
      p.nome ilike '%' || btrim(p_termo) || '%'
      or p.codigo_protheus ilike '%' || btrim(p_termo) || '%'
      or p.colour_index ilike '%' || btrim(p_termo) || '%'
    )
    and exists (
      select 1
      from public.consultar_disponibilidade_produto(p.id) d
      where d.disponivel > 0
    )
  order by p.nome, p.codigo_protheus
  limit 30;
$$;

revoke all on function public.buscar_produtos_com_saldo_atual(text) from public, anon, authenticated, service_role;
grant execute on function public.buscar_produtos_com_saldo_atual(text) to authenticated;

notify pgrst, 'reload schema';
commit;