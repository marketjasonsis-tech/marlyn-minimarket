-- Eliminar un cliente que ya tiene ventas o movimientos de cuenta
-- corriente: ventas.cliente_id referencia a clientes sin cascade, así
-- que el borrado real choca. Mismo criterio que productos.activo: el
-- front intenta el delete real primero y, si el cliente tiene historial,
-- lo marca activo = false y deja de listarlo (clientes, ventas,
-- reportes) sin perder las ventas que lo nombran.
alter table public.clientes
  add column activo boolean not null default true;

comment on column public.clientes.activo is
  'false = "eliminado": no aparece en listados ni se puede fiar, pero se conserva porque tiene ventas o movimientos de cuenta corriente.';
