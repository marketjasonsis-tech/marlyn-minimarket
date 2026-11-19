-- ============================================================
-- BORRAR CLIENTES DE PRUEBA "X" y "X PRUEBA" — 2026-11-19
--
-- Pedido de Jason: sacar los clientes de prueba de fiado.
--
-- NO ES UNA MIGRACIÓN: borra DATOS, se corre a mano una sola vez desde
-- el SQL Editor de Supabase. Antes: /reportes → "Descargar backup
-- completo".
--
-- QUÉ HACE, para cada cliente cuyo nombre sea exactamente X o X PRUEBA
-- (sin distinguir mayúsculas):
--   1) Devuelve el stock de sus ventas confirmadas (las anuladas ya lo
--      devolvieron).
--   2) Borra movimientos de stock, pagos, ítems y movimientos de cuenta
--      corriente de esas ventas, las ventas, y por último el cliente.
--
-- SE FRENA (raise exception, no borra nada) si alguna de esas ventas
-- tiene un pago que no sea fiado: tocaría la caja, y eso se revisa a
-- mano. Los movimientos de cuenta corriente sin venta (pagos sueltos)
-- se van con el cliente por cascade.
--
-- Corré primero el SELECT de abajo para ver qué clientes agarra.
-- ============================================================

select c.id, c.nombre, c.saldo_cuenta_corriente,
       (select count(*) from public.ventas v where v.cliente_id = c.id) as ventas
from public.clientes c
where upper(trim(c.nombre)) in ('X', 'X PRUEBA');

begin;

do $$
declare
  v_clientes uuid[];
  v_ventas uuid[];
begin
  select coalesce(array_agg(id), '{}') into v_clientes
  from public.clientes
  where upper(trim(nombre)) in ('X', 'X PRUEBA');

  select coalesce(array_agg(id), '{}') into v_ventas
  from public.ventas
  where cliente_id = any (v_clientes);

  if exists (
    select 1 from public.ventas_pagos
    where venta_id = any (v_ventas) and medio <> 'fiado'
  ) then
    raise exception 'Hay ventas de estos clientes con pagos que no son fiado: revisar la caja a mano.';
  end if;

  -- 1) Stock de las ventas todavía confirmadas
  update public.productos p
  set stock_actual = p.stock_actual + s.cantidad,
      actualizado_en = now()
  from (
    select vi.producto_id, sum(vi.cantidad) as cantidad
    from public.ventas_items vi
    join public.ventas v on v.id = vi.venta_id
    where v.id = any (v_ventas) and v.estado = 'confirmada'
    group by vi.producto_id
  ) s
  where p.id = s.producto_id;

  -- 2) Todo lo que apunta a esas ventas, las ventas y los clientes
  delete from public.movimientos_cuenta_corriente
    where venta_id = any (v_ventas) or cliente_id = any (v_clientes);
  delete from public.movimientos_stock where venta_id = any (v_ventas);
  delete from public.ventas_pagos where venta_id = any (v_ventas);
  delete from public.ventas_items where venta_id = any (v_ventas);
  delete from public.ventas where id = any (v_ventas);
  delete from public.clientes where id = any (v_clientes);

  raise notice 'Borrados % clientes y % ventas.', cardinality(v_clientes), cardinality(v_ventas);
end $$;

-- Control: tiene que dar 0 filas.
select id, nombre from public.clientes where upper(trim(nombre)) in ('X', 'X PRUEBA');

-- Si está bien: commit;   Si algo no cuadra: rollback;
commit;
