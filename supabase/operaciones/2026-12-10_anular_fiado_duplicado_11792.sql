-- ============================================================
-- ANULAR EL FIADO DUPLICADO #11792 — 2026-12-10
--
-- Pedido del comercio por WhatsApp (10/12): "se hizo un fiado pero se
-- duplicó en el sistema". Ventas #11791 y #11792 del 6/12 23:44, misma
-- clienta, mismo carrito (aceite, 150 g de aceituna, 3 cereal mix:
-- $9.900), registradas con 1,6 segundos de diferencia. La causa y el
-- arreglo están en la migración 20261210100000_registrar_venta_idempotente.
--
-- NO ES UNA MIGRACIÓN: cambia DATOS, se corre a mano una sola vez desde
-- el SQL Editor de Supabase. Antes: /reportes → "Descargar backup
-- completo".
--
-- Por qué no desde la app: "Anular" solo aparece en las ventas del
-- turno abierto, y el turno de esa noche se cerró el 10/12; además
-- anular_venta() pide una sesión iniciada, que el SQL Editor no tiene.
--
-- QUÉ HACE con la #11792 (la segunda; la #11791 queda como la real):
--   1) Devuelve el stock con movimientos 'anulacion_venta', igual que
--      anular_venta().
--   2) Le resta el fiado ($9.900) al saldo de la clienta.
--   3) Borra el movimiento de cuenta corriente de esa venta: si no, la
--      cuenta seguiría mostrando el fiado dos veces aunque el saldo ya
--      no lo incluya.
--   4) Marca la venta anulada, con el motivo: sigue en Auditoría.
-- No toca la caja: fue fiado entero, nunca entró plata.
--
-- SE FRENA (raise exception, no cambia nada) si las ventas ya no están
-- como se encontraron hoy: la #11792 anulada, las dos distintas, algún
-- pago que no sea fiado, o un recargo/actualización de precios en la
-- cuenta después del duplicado (entonces el monto a descontar ya no es
-- $9.900 y se revisa a mano). Fiados o pagos nuevos de la clienta no
-- molestan: restar $9.900 sigue siendo correcto.
--
-- Corré primero el SELECT de abajo para ver qué agarra.
-- ============================================================

select v.numero, v.estado, v.total, v.creado_en, c.nombre, c.saldo_cuenta_corriente
from public.ventas v
join public.clientes c on c.id = v.cliente_id
where v.numero in (11791, 11792)
order by v.numero;

begin;

do $$
declare
  v_original public.ventas%rowtype;
  v_duplicada public.ventas%rowtype;
  v_fiado_en timestamptz;
  v_monto_fiado numeric(12, 2);
  v_item record;
begin
  select * into v_original from public.ventas where numero = 11791;
  select * into v_duplicada from public.ventas where numero = 11792 for update;

  if v_original.id is null or v_duplicada.id is null then
    raise exception 'No encontré las ventas #11791 y #11792.';
  end if;

  if v_duplicada.estado <> 'confirmada' then
    raise exception 'La #11792 ya está %: no hay nada que hacer.', v_duplicada.estado;
  end if;

  if v_original.estado <> 'confirmada' then
    raise exception 'La #11791 no está confirmada: revisar a mano antes de anular la #11792.';
  end if;

  if v_duplicada.cliente_id is distinct from v_original.cliente_id
     or v_duplicada.total <> v_original.total
     or v_duplicada.total <> 9900 then
    raise exception 'Las ventas #11791 y #11792 no son iguales: revisar a mano.';
  end if;

  if exists (
    (select producto_id, cantidad, subtotal from public.ventas_items where venta_id = v_original.id
     except all
     select producto_id, cantidad, subtotal from public.ventas_items where venta_id = v_duplicada.id)
    union all
    (select producto_id, cantidad, subtotal from public.ventas_items where venta_id = v_duplicada.id
     except all
     select producto_id, cantidad, subtotal from public.ventas_items where venta_id = v_original.id)
  ) then
    raise exception 'Las ventas #11791 y #11792 no tienen los mismos productos: revisar a mano.';
  end if;

  if exists (select 1 from public.ventas_pagos where venta_id = v_duplicada.id and medio <> 'fiado') then
    raise exception 'La #11792 tiene un pago que no es fiado (tocaría la caja): revisar a mano.';
  end if;

  select creado_en, monto into v_fiado_en, v_monto_fiado
  from public.movimientos_cuenta_corriente
  where venta_id = v_duplicada.id and tipo = 'fiado';

  if v_fiado_en is null then
    raise exception 'La #11792 no tiene movimiento de fiado en la cuenta corriente: revisar a mano.';
  end if;

  if exists (
    select 1 from public.movimientos_cuenta_corriente
    where cliente_id = v_duplicada.cliente_id
      and creado_en > v_fiado_en
      and tipo in ('recargo', 'actualizacion')
  ) then
    raise exception 'Hubo un recargo o una actualización de precios en la cuenta después del duplicado: revisar a mano.';
  end if;

  -- 1) Stock de vuelta
  for v_item in select producto_id, cantidad from public.ventas_items where venta_id = v_duplicada.id
  loop
    update public.productos
    set stock_actual = stock_actual + v_item.cantidad,
        actualizado_en = now()
    where id = v_item.producto_id;

    insert into public.movimientos_stock (producto_id, tipo, cantidad, venta_id, motivo)
    values (v_item.producto_id, 'anulacion_venta', v_item.cantidad, v_duplicada.id, 'Venta #11792 duplicada');
  end loop;

  -- 2) Saldo de la clienta
  update public.clientes
  set saldo_cuenta_corriente = saldo_cuenta_corriente - v_monto_fiado
  where id = v_duplicada.cliente_id;

  -- 3) El fiado repetido sale de la cuenta corriente
  delete from public.movimientos_cuenta_corriente
  where venta_id = v_duplicada.id and tipo = 'fiado';

  -- 4) Venta anulada, con el motivo
  update public.ventas
  set estado = 'anulada',
      anulada_en = now(),
      motivo_anulacion = 'Duplicada: el sistema registró dos veces la venta #11791 al cobrar. Anulada a pedido del comercio (10/12/2026).'
  where id = v_duplicada.id;

  raise notice 'Venta #11792 anulada: stock devuelto y $% descontados de la cuenta.', v_monto_fiado;
end $$;

-- Control: la #11792 tiene que figurar anulada, el saldo $9.900 menos
-- que en el SELECT de arriba, y un solo fiado de $9.900 del 6/12 23:44.
select v.numero, v.estado, c.saldo_cuenta_corriente
from public.ventas v
join public.clientes c on c.id = v.cliente_id
where v.numero in (11791, 11792)
order by v.numero;

select m.tipo, m.monto, m.creado_en, v.numero
from public.movimientos_cuenta_corriente m
left join public.ventas v on v.id = m.venta_id
where m.cliente_id = (select cliente_id from public.ventas where numero = 11791)
order by m.creado_en desc
limit 5;

-- Si está bien: commit;   Si algo no cuadra: rollback;
commit;
