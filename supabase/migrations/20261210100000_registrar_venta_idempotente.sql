-- Reportado por el cliente (2026-12-10): un fiado del 6/12 23:44 quedó
-- dos veces en la cuenta corriente de una clienta — ventas
-- #11791 y #11792, mismo carrito, 1,6 segundos de diferencia.
--
-- Causa: registrar_venta() no es idempotente. Si la venta se guarda
-- pero la respuesta no llega al navegador (corte de red justo después
-- del commit), el front muestra error, deja el carrito como estaba y
-- "Cobrar" vuelve a estar habilitado: el reintento registra la misma
-- venta otra vez (Chrome también reenvía solo un POST cuando se cae
-- una conexión reutilizada, con el mismo efecto). En 12.323 ventas hay
-- dos casos así: este y #9209/#9210 ($800 por transferencia, 2,6 s).
--
-- Arreglo: el front manda el id del carrito (p_carrito_id). La clave
-- de cobro es ese id + una huella de lo que se cobra (cliente, ítems,
-- pagos, recargo). Si ya hay una venta confirmada con esa clave, se
-- devuelve esa en vez de registrar otra — el reintento termina como
-- si el primer intento hubiera respondido bien. Si el cajero cambió
-- algo del carrito entre un intento y otro, la huella cambia y es otra
-- venta, igual que antes de este arreglo. Después de un cobro que
-- respondió bien el carrito se cierra y el siguiente tiene otro id, así
-- que dos ventas iguales seguidas (dos clientes que llevan lo mismo)
-- siguen siendo dos ventas.
--
-- Se dedupe contra ventas CONFIRMADAS: si el cajero anuló la que había
-- quedado y vuelve a cobrar el mismo carrito, se registra de nuevo.

alter table public.ventas add column clave_cobro text;

-- Respaldo del lock de más abajo: aunque dos llamadas con la misma
-- clave llegaran a la vez, no pueden quedar dos ventas confirmadas.
create unique index ventas_clave_cobro_confirmada_idx
  on public.ventas (clave_cobro)
  where clave_cobro is not null and estado = 'confirmada';

-- Cambia la lista de parámetros: `create or replace` dejaría la versión
-- de 5 parámetros viva como sobrecarga (ver 20260825100000).
drop function if exists public.registrar_venta(uuid, uuid, jsonb, jsonb, numeric);

create function public.registrar_venta(
  p_turno_caja_id uuid,
  p_cliente_id uuid,
  p_items jsonb,
  p_pagos jsonb,
  p_recargo_monto numeric default 0,
  -- null = sin deduplicar (llamadas viejas o de test), como hasta ahora.
  p_carrito_id uuid default null
)
returns table (id uuid, numero bigint, creado_en timestamptz)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_venta_id uuid;
  v_numero bigint;
  v_creado_en timestamptz;
  v_subtotal numeric(12, 2) := 0;
  v_total numeric(12, 2) := 0;
  v_total_pagado numeric(12, 2) := 0;
  v_total_vuelto numeric(12, 2) := 0;
  v_item jsonb;
  v_pago jsonb;
  v_stock_disponible numeric(14, 6);
  v_neto_efectivo numeric(12, 2);
  v_clave_cobro text;
begin
  if not coalesce(public.auth_activo(), false) then
    raise exception 'No tenés una sesión activa para registrar una venta';
  end if;

  if p_carrito_id is not null then
    v_clave_cobro := p_carrito_id::text || ':' || md5(
      jsonb_build_array(p_cliente_id, p_items, p_pagos, coalesce(p_recargo_monto, 0))::text
    );

    -- Un reintento que llega mientras el primer intento todavía no
    -- terminó espera acá a que confirme, y entonces lo encuentra.
    perform pg_advisory_xact_lock(hashtextextended(v_clave_cobro, 0));

    -- Antes de revisar stock: si el primer intento se llevó lo último
    -- que quedaba, el reintento igual tiene que devolver esa venta, no
    -- un "Quedan 0 unidades".
    return query
      select v.id, v.numero, v.creado_en
      from public.ventas v
      where v.clave_cobro = v_clave_cobro
        and v.estado = 'confirmada';
    if found then
      return;
    end if;
  end if;

  if p_items is null or jsonb_array_length(p_items) = 0 then
    raise exception 'La venta no tiene productos cargados';
  end if;

  if p_pagos is null or jsonb_array_length(p_pagos) = 0 then
    raise exception 'La venta no tiene ningún pago cargado';
  end if;

  if coalesce(p_recargo_monto, 0) < 0 then
    raise exception 'El recargo no puede ser negativo';
  end if;

  for v_item in select * from jsonb_array_elements(p_items)
  loop
    select stock_actual into v_stock_disponible
    from public.productos
    where productos.id = (v_item ->> 'producto_id')::uuid
    for update;

    if v_stock_disponible is null then
      raise exception 'El producto % no existe', v_item ->> 'producto_id';
    end if;

    if v_stock_disponible < (v_item ->> 'cantidad')::numeric then
      raise exception 'Quedan % unidades disponibles', v_stock_disponible;
    end if;

    v_subtotal := v_subtotal + (v_item ->> 'subtotal')::numeric;
  end loop;

  v_total := v_subtotal + coalesce(p_recargo_monto, 0);

  for v_pago in select * from jsonb_array_elements(p_pagos)
  loop
    v_total_pagado := v_total_pagado + (v_pago ->> 'monto')::numeric;
    v_total_vuelto := v_total_vuelto + coalesce((v_pago ->> 'vuelto')::numeric, 0);
  end loop;

  if (v_total_pagado - v_total_vuelto) <> v_total then
    raise exception 'Los pagos cargados ($%) no cubren el total de la venta ($%)',
      (v_total_pagado - v_total_vuelto), v_total;
  end if;

  insert into public.ventas (turno_caja_id, cliente_id, usuario_id, subtotal, total, clave_cobro)
  values (p_turno_caja_id, p_cliente_id, auth.uid(), v_subtotal, v_total, v_clave_cobro)
  returning ventas.id, ventas.numero, ventas.creado_en into v_venta_id, v_numero, v_creado_en;

  for v_item in select * from jsonb_array_elements(p_items)
  loop
    insert into public.ventas_items (venta_id, producto_id, cantidad, precio_unitario, subtotal)
    values (
      v_venta_id,
      (v_item ->> 'producto_id')::uuid,
      (v_item ->> 'cantidad')::numeric,
      (v_item ->> 'precio_unitario')::numeric,
      (v_item ->> 'subtotal')::numeric
    );

    update public.productos
    set stock_actual = stock_actual - (v_item ->> 'cantidad')::numeric,
        actualizado_en = now()
    where productos.id = (v_item ->> 'producto_id')::uuid;

    insert into public.movimientos_stock (producto_id, tipo, cantidad, venta_id, usuario_id)
    values (
      (v_item ->> 'producto_id')::uuid,
      'venta',
      -1 * (v_item ->> 'cantidad')::numeric,
      v_venta_id,
      auth.uid()
    );
  end loop;

  for v_pago in select * from jsonb_array_elements(p_pagos)
  loop
    insert into public.ventas_pagos (venta_id, medio, monto, vuelto)
    values (
      v_venta_id,
      v_pago ->> 'medio',
      (v_pago ->> 'monto')::numeric,
      coalesce((v_pago ->> 'vuelto')::numeric, 0)
    );

    if (v_pago ->> 'medio') = 'fiado' then
      if p_cliente_id is null then
        raise exception 'El fiado necesita un cliente asociado a la venta';
      end if;

      update public.clientes
      set saldo_cuenta_corriente = saldo_cuenta_corriente + (v_pago ->> 'monto')::numeric
      where clientes.id = p_cliente_id;

      insert into public.movimientos_cuenta_corriente (cliente_id, venta_id, tipo, monto, creado_por)
      values (p_cliente_id, v_venta_id, 'fiado', (v_pago ->> 'monto')::numeric, auth.uid());
    elsif (v_pago ->> 'medio') = 'efectivo' then
      v_neto_efectivo := (v_pago ->> 'monto')::numeric - coalesce((v_pago ->> 'vuelto')::numeric, 0);

      if v_neto_efectivo > 0 then
        insert into public.movimientos_caja (turno_id, tipo, monto, motivo, usuario_id)
        values (p_turno_caja_id, 'ingreso', v_neto_efectivo, 'Venta #' || v_numero, auth.uid());
      end if;
    end if;
  end loop;

  return query select v_venta_id, v_numero, v_creado_en;
end;
$$;
