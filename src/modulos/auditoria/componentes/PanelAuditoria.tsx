"use client";

import { useMemo, useRef, useState } from "react";
import { Boton } from "@/componentes/Boton";
import { Campo } from "@/componentes/Campo";
import { Insignia } from "@/componentes/Insignia";
import { crearClienteNavegador } from "@/lib/supabase/cliente";
import { formatearFechaHora } from "@/lib/formato";
import { hoyISO } from "@/modulos/reportes/consultas/calculos";
import { hace30Dias, listarAuditoria, type FiltrosAuditoria } from "../consultas/auditoria";
import { INFO_TIPO_AUDITORIA } from "../tipos";
import type { MovimientoAuditoria, TipoMovimientoAuditoria, UsuarioParaFiltro } from "../tipos";
import { BotonExportarAuditoria } from "./BotonExportarAuditoria";

const platita = new Intl.NumberFormat("es-AR", { style: "currency", currency: "ARS" });
const numero = new Intl.NumberFormat("es-AR");

// Los movimientos de stock van en unidades del producto (kg, litro,
// unidad — no plata); el resto va en pesos. turno_cierre es el único
// caso dinámico: negativo es faltante (la señal más directa de "pasó
// algo"), así que se marca alerta aunque el tipo en general sea ok.
function formatearMonto(movimiento: MovimientoAuditoria): string {
  if (movimiento.tipo.startsWith("stock_")) {
    const signo = movimiento.monto > 0 ? "+" : "";
    return `${signo}${numero.format(movimiento.monto)}`;
  }
  return platita.format(movimiento.monto);
}

function varianteDe(movimiento: MovimientoAuditoria): "ok" | "alerta" {
  if (movimiento.tipo === "turno_cierre") return movimiento.monto < 0 ? "alerta" : "ok";
  return INFO_TIPO_AUDITORIA[movimiento.tipo].variante;
}

export function PanelAuditoria({
  movimientosIniciales,
  hayMasInicial,
  usuarios,
}: {
  movimientosIniciales: MovimientoAuditoria[];
  hayMasInicial: boolean;
  usuarios: UsuarioParaFiltro[];
}) {
  const [filtros, setFiltros] = useState<FiltrosAuditoria>(() => ({
    desde: hace30Dias(),
    hasta: hoyISO(),
    usuarioId: null,
    tipo: null,
  }));
  const [movimientos, setMovimientos] = useState(movimientosIniciales);
  const [hayMas, setHayMas] = useState(hayMasInicial);
  const [cargando, setCargando] = useState<"rango" | "mas" | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Cada tanda tarda segundos: si mientras tanto se cambió un filtro (o
  // se pidió otra cosa), la respuesta vieja se descarta en vez de pisar
  // la lista nueva.
  const pedidoActual = useRef(0);

  const nombrePorId = useMemo(() => new Map(usuarios.map((usuario) => [usuario.id, usuario.nombre])), [usuarios]);

  // Usuario y Tipo van en la consulta (antes se filtraban acá sobre las
  // 1000 más recientes del rango, y con 30 días eso eran 2-3 días).
  async function buscar(nuevos: FiltrosAuditoria) {
    if (!nuevos.desde || !nuevos.hasta || nuevos.desde > nuevos.hasta) return;
    setFiltros(nuevos);
    const pedido = ++pedidoActual.current;
    setCargando("rango");
    setError(null);
    try {
      const resultado = await listarAuditoria(crearClienteNavegador(), nuevos);
      if (pedido !== pedidoActual.current) return;
      setMovimientos(resultado.movimientos);
      setHayMas(resultado.hayMas);
    } catch {
      if (pedido === pedidoActual.current) setError("No se pudo cargar ese rango. Probá de nuevo.");
    } finally {
      if (pedido === pedidoActual.current) setCargando(null);
    }
  }

  async function cargarMas() {
    const ultimo = movimientos[movimientos.length - 1];
    if (!ultimo) return;
    const pedido = ++pedidoActual.current;
    setCargando("mas");
    setError(null);
    try {
      const resultado = await listarAuditoria(crearClienteNavegador(), filtros, { fecha: ultimo.fecha, id: ultimo.id });
      if (pedido !== pedidoActual.current) return;
      setMovimientos((anteriores) => [...anteriores, ...resultado.movimientos]);
      setHayMas(resultado.hayMas);
    } catch {
      if (pedido === pedidoActual.current) setError("No se pudieron cargar más movimientos. Probá de nuevo.");
    } finally {
      if (pedido === pedidoActual.current) setCargando(null);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end gap-3">
        <Campo
          etiqueta="Desde"
          id="auditoriaDesde"
          type="date"
          value={filtros.desde}
          max={filtros.hasta}
          onChange={(evento) => buscar({ ...filtros, desde: evento.target.value })}
        />
        <Campo
          etiqueta="Hasta"
          id="auditoriaHasta"
          type="date"
          value={filtros.hasta}
          max={hoyISO()}
          onChange={(evento) => buscar({ ...filtros, hasta: evento.target.value })}
        />

        <label className="flex flex-col gap-1.5 text-sm">
          <span className="text-texto-suave">Usuario</span>
          <select
            value={filtros.usuarioId ?? "todos"}
            onChange={(evento) =>
              buscar({ ...filtros, usuarioId: evento.target.value === "todos" ? null : evento.target.value })
            }
            className="rounded-[var(--radius-base)] border border-linea bg-superficie px-3 py-2 text-texto outline-none focus-visible:border-acento focus-visible:ring-2 focus-visible:ring-acento/40"
          >
            <option value="todos">Todos</option>
            {usuarios.map((usuario) => (
              <option key={usuario.id} value={usuario.id}>
                {usuario.nombre}
              </option>
            ))}
          </select>
        </label>

        <label className="flex flex-col gap-1.5 text-sm">
          <span className="text-texto-suave">Tipo</span>
          <select
            value={filtros.tipo ?? "todos"}
            onChange={(evento) =>
              buscar({
                ...filtros,
                tipo: evento.target.value === "todos" ? null : (evento.target.value as TipoMovimientoAuditoria),
              })
            }
            className="rounded-[var(--radius-base)] border border-linea bg-superficie px-3 py-2 text-texto outline-none focus-visible:border-acento focus-visible:ring-2 focus-visible:ring-acento/40"
          >
            <option value="todos">Todos</option>
            {(Object.keys(INFO_TIPO_AUDITORIA) as TipoMovimientoAuditoria[]).map((tipo) => (
              <option key={tipo} value={tipo}>
                {INFO_TIPO_AUDITORIA[tipo].etiqueta}
              </option>
            ))}
          </select>
        </label>

        <div className="ml-auto">
          <BotonExportarAuditoria
            filtros={filtros}
            deshabilitado={movimientos.length === 0 || cargando === "rango"}
            nombrePorId={nombrePorId}
          />
        </div>
      </div>

      {error && (
        <p className="rounded-[var(--radius-base)] bg-alerta-fondo px-3 py-2 text-sm text-alerta">{error}</p>
      )}

      <div
        className={`overflow-x-auto rounded-[var(--radius-base)] border border-linea bg-superficie transition-opacity ${cargando === "rango" ? "opacity-50" : ""}`}
      >
        {movimientos.length === 0 ? (
          <p className="px-3 py-10 text-center text-sm text-texto-suave">
            No hay movimientos que coincidan con lo elegido.
          </p>
        ) : (
          <table className="w-full border-collapse">
            <thead>
              <tr>
                {["Fecha", "Usuario", "Tipo", "Detalle", "Monto"].map((columna) => (
                  <th
                    key={columna}
                    className={`border-b border-linea px-2.5 py-1.5 font-[family-name:var(--font-numero)] text-[10px] font-medium uppercase tracking-wider text-texto-suave ${
                      columna === "Monto" ? "text-right" : "text-left"
                    }`}
                  >
                    {columna}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {movimientos.map((movimiento) => (
                <tr key={`${movimiento.tipo}-${movimiento.id}`} className="border-b border-linea last:border-b-0">
                  <td className="numero px-2.5 py-1.5 text-xs text-texto-suave">
                    {formatearFechaHora(movimiento.fecha)}
                  </td>
                  <td className="px-2.5 py-1.5 text-xs text-texto">
                    {movimiento.usuarioId ? (nombrePorId.get(movimiento.usuarioId) ?? "—") : "—"}
                  </td>
                  <td className="px-2.5 py-1.5">
                    <Insignia variante={varianteDe(movimiento)}>{INFO_TIPO_AUDITORIA[movimiento.tipo].etiqueta}</Insignia>
                  </td>
                  <td className="px-2.5 py-1.5 text-xs text-texto-suave">{movimiento.descripcion}</td>
                  <td className="numero px-2.5 py-1.5 text-right text-xs">{formatearMonto(movimiento)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {movimientos.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-xs text-texto-suave">
            {hayMas
              ? `Se ven los ${numero.format(movimientos.length)} más recientes del rango.`
              : "Se ven todos los movimientos del rango."}
          </p>
          {hayMas && (
            <Boton type="button" variante="fantasma" onClick={cargarMas} disabled={cargando !== null}>
              {cargando === "mas" ? "Cargando…" : "Cargar 1000 más"}
            </Boton>
          )}
        </div>
      )}
    </div>
  );
}
