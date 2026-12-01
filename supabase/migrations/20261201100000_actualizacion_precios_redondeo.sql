-- Pedido del cliente (2026-12-01): la actualización de precios del fiado
-- salía con decimales (ej. $6.882,57) cuando los aumentos reales son de
-- $100, $200, $300. Los centavos vienen de la mercadería por kilo (0,787 kg
-- x un aumento de $200) y de las ventas mixtas (solo se actualiza la parte
-- fiada). Decisión: el detalle por producto queda exacto, pero el TOTAL que
-- se suma a la cuenta se redondea al múltiplo de $100 más cercano
-- (6.882,57 -> 6.900). Si el redondeo da 0 no se cobra nada.
create or replace function public.registrar_actualizacion_precios_fiado(p_cliente_id uuid)
returns numeric
language plpgsql
security definer
set search_path = public
as $$
declare
  v_total numeric(12, 2);
  v_productos int;
  v_detalle jsonb;
begin
  if not coalesce(public.auth_activo(), false) then
    raise exception 'No tenés una sesión activa para registrar este movimiento';
  end if;

  if coalesce(public.auth_rol(), '') <> 'dueño' then
    raise exception 'Solo el dueño puede actualizar los precios de un fiado';
  end if;

  select
    coalesce(round(sum(f.diferencia) filter (where f.diferencia > 0) / 100, 0) * 100, 0),
    count(*) filter (where f.diferencia > 0),
    coalesce(jsonb_agg(to_jsonb(f) order by f.fiado_en), '[]'::jsonb)
  into v_total, v_productos, v_detalle
  from public.calcular_actualizacion_precios_fiado(p_cliente_id) f;

  if v_total <= 0 then
    raise exception 'No hay ningún precio que haya subido desde que se llevó la mercadería';
  end if;

  update public.clientes
  set saldo_cuenta_corriente = saldo_cuenta_corriente + v_total
  where id = p_cliente_id;

  if not found then
    raise exception 'El cliente no existe';
  end if;

  insert into public.movimientos_cuenta_corriente (cliente_id, tipo, monto, nota, detalle, creado_por)
  values (
    p_cliente_id,
    'actualizacion',
    v_total,
    'Actualización de precios — ' || v_productos || ' producto' || case when v_productos = 1 then '' else 's' end,
    v_detalle,
    auth.uid()
  );

  return v_total;
end;
$$;
