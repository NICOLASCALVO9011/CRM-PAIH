import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { supabase, errorText } from "../lib/supabase";
import { useSession } from "../lib/session";
import { useQuery } from "../lib/useQuery";
import { cop, descargarCSV, fecha, fechaHora, hoy, mesMas, nombreMes } from "../lib/format";
import { ESTADO_COMISION, TIPOS_VENTA, usePuedeVerComisiones, type FilaComision, type Liquidacion } from "../lib/comisiones";
import { ErrorBox, Panel } from "../components/ui";
import { MarcarPago } from "../components/MarcarPago";
import { useConfirmar } from "../components/Confirmar";
import { useNombreEmpresa } from "../lib/nombreSistema";
import { Paginada } from "../components/Paginacion";

const sumaDe = (fs: FilaComision[]) => fs.reduce((a, f) => a + Number(f.total), 0);

/** Liquidación mensual de comisiones: lo ganado el mes anterior, por comercial, exportable. */
export default function Comisiones() {
  const empresa = useNombreEmpresa();
  const { confirmar } = useConfirmar();
  const { nombre, puede } = useSession();
  const puedeAprobar = usePuedeVerComisiones();
  const mesHoy = hoy().slice(0, 8) + "01";
  const [mes, setMes] = useState(mesHoy);
  const [msg, setMsg] = useState("");
  const [ocupado, setOcupado] = useState(false);

  const q = useQuery(() => supabase.rpc("calcular_comisiones", { p_mes: mes }), [mes]);
  const liq = useQuery(() => supabase.from("liquidaciones").select("*").eq("mes", mes).maybeSingle(), [mes]);
  const filas = useMemo(() => (q.data as FilaComision[] | null) ?? [], [q.data]);
  const cerrada = liq.data as Liquidacion | null;
  const aPagar = filas.filter((f) => f.estado !== "falta_pago");
  const pendientes = filas.filter((f) => f.estado === "falta_pago");

  const porComercial = useMemo(() => {
    const m = new Map<string | null, FilaComision[]>();
    aPagar.forEach((f) => m.set(f.perfil_id, [...(m.get(f.perfil_id) ?? []), f]));
    return [...m.entries()]
      .map(([id, fs]) => ({ id, fs, total: sumaDe(fs) }))
      .sort((a, b) => b.total - a.total);
  }, [aPagar]);

  const recargar = () => {
    q.reload();
    liq.reload();
  };
  const cerrar = async () => {
    if (!(await confirmar({ titulo: "Cerrar liquidación", mensaje: `¿Cerrar la liquidación de ${nombreMes(mes)} por ${cop(sumaDe(aPagar))}? Queda guardada tal como está y esas oportunidades no se vuelven a pagar.`, textoAceptar: "Cerrar liquidación" }))) return;
    setOcupado(true);
    const { data, error } = await supabase.rpc("cerrar_liquidacion", { p_mes: mes });
    setOcupado(false);
    setMsg(error ? "No se cerró: " + errorText(error) : `Liquidación cerrada con ${data} comisiones.`);
    recargar();
  };
  const reabrir = async () => {
    if (!(await confirmar({ titulo: "Reabrir liquidación", mensaje: "¿Reabrir la liquidación? Se vuelve a calcular con los porcentajes y datos actuales.", textoAceptar: "Reabrir" }))) return;
    setOcupado(true);
    const { error } = await supabase.rpc("reabrir_liquidacion", { p_mes: mes });
    setOcupado(false);
    setMsg(error ? "No se reabrió: " + errorText(error) : "Liquidación reabierta.");
    recargar();
  };
  const marcarPago = async (f: FilaComision, dia: string) => {
    if (!f.oportunidad_id || !dia) return;
    const { error } = await supabase.from("oportunidades").update({ pago_recibido: dia }).eq("id", f.oportunidad_id);
    setMsg(error ? "No se marcó el pago: " + errorText(error) : `Pago de ${f.entidad} marcado el ${fecha(dia)}.`);
    recargar();
  };

  const exportar = () => {
    const t: (string | number | null)[][] = [
      [`Liquidación de comisiones ${empresa} · ${nombreMes(mes)}`, cerrada ? `Cerrada el ${fechaHora(cerrada.cerrada_en)}` : "Borrador (sin cerrar)"],
      [],
      ["Comercial", "Entidad", "Oportunidad", "Tipo", "Ganada", "Pago del cliente", "Valor mensual", "Implementación", "Comisión implementación", "Comisión suscripción", "Bono", "Total", "Estado", "Cálculo"],
    ];
    [...aPagar, ...pendientes].forEach((f) =>
      t.push([nombre(f.perfil_id), f.entidad, f.titulo, TIPOS_VENTA[f.tipo] ?? f.tipo, f.ganada_en, f.pago_recibido, Number(f.valor_mensual), Number(f.valor_implementacion),
        Number(f.comision_implementacion), Number(f.comision_suscripcion), Number(f.bono), Number(f.total), ESTADO_COMISION[f.estado], f.detalle]),
    );
    t.push([], ["Total por comercial", "", "", "", "", "", "", "", "", "", "", "A pagar"]);
    porComercial.forEach((c) => t.push([nombre(c.id), "", "", "", "", "", "", "", "", "", "", c.total]));
    t.push(["Total", "", "", "", "", "", "", "", "", "", "", sumaDe(aPagar)]);
    descargarCSV(`comisiones-paih-${mes.slice(0, 7)}.csv`, t);
  };

  const mesVentas = nombreMes(mesMas(mes, -1));
  return (
    <>
      <div className="page-head">
        <div>
          <h1>Comisiones</h1>
          <p className="sub">
            Liquidación de {nombreMes(mes)}: lo ganado en {mesVentas}, más lo anterior cuyo cliente pagó en {mesVentas}.
          </p>
        </div>
        <div className="actions">
          <button type="button" className="btn" onClick={() => setMes(mesMas(mes, -1))}>‹ Mes anterior</button>
          <button type="button" className="btn" onClick={() => setMes(mesMas(mes, 1))} disabled={mes >= mesMas(mesHoy, 1)}>Mes siguiente ›</button>
          {puede("exportar") && <button type="button" className="btn" onClick={exportar} disabled={!filas.length}>Exportar a Excel (CSV)</button>}
        </div>
      </div>

      <ErrorBox error={q.error || liq.error} reintentar={recargar} />
      {msg && <div className="okbox" role="status" style={{ marginBottom: 12 }}>{msg}</div>}

      <div className="kpis" style={{ marginBottom: 16 }}>
        <div className="kpi">
          <span>{cerrada ? "Liquidado" : "A pagar"}</span>
          <b>{cop(sumaDe(aPagar))}</b>
          <small>{aPagar.length} oportunidades</small>
        </div>
        <div className="kpi">
          <span>Esperando pago del cliente</span>
          <b>{cop(sumaDe(pendientes))}</b>
          <small>{pendientes.length} oportunidades · se pagan el mes siguiente al pago</small>
        </div>
        <div className="kpi">
          <span>Estado</span>
          <b>{cerrada ? "Cerrada" : mes > mesHoy ? "Proyección" : "Borrador"}</b>
          <small>{cerrada ? `${fechaHora(cerrada.cerrada_en)} · ${nombre(cerrada.cerrada_por)}` : "Cambia hasta que se cierre"}</small>
        </div>
      </div>

      {puedeAprobar && (
        <div className="actions" style={{ marginBottom: 16 }}>
          {cerrada ? (
            <button type="button" className="btn" onClick={reabrir} disabled={ocupado}>Reabrir liquidación</button>
          ) : (
            <button type="button" className="btn primary" onClick={cerrar} disabled={ocupado || mes > mesHoy || !aPagar.length}
              title={mes > mesHoy ? "Se cierra cuando empiece el mes" : undefined}>
              Cerrar liquidación de {nombreMes(mes)}
            </button>
          )}
        </div>
      )}

      <Panel titulo={`Por comercial · ${nombreMes(mes)}`} color="fact">
        {!q.loading && !aPagar.length && <p className="empty">No hay comisiones para esta liquidación.</p>}
        {porComercial.map((c) => (
          <div key={c.id ?? "sin"} style={{ marginBottom: 18 }}>
            <h3 style={{ margin: "4px 0 6px" }}>
              {nombre(c.id)} · {cop(c.total)}
            </h3>
            <Paginada filas={c.fs}>
              {(visibles) => (
                <>
                <div className="tabla-scroll">
                  <table className="tabla-pronostico">
                    <thead>
                      <tr>
                        <th>Entidad</th>
                        <th>Tipo</th>
                        <th>Ganada</th>
                        <th>Pago cliente</th>
                        <th>Mensual</th>
                        <th>Implementación</th>
                        <th>Comisión</th>
                      </tr>
                    </thead>
                    <tbody>
                      {visibles.map((f) => (
                        <tr key={f.oportunidad_id ?? f.titulo}>
                          <td>
                            {f.oportunidad_id ? <Link to={`/oportunidades/${f.oportunidad_id}`}>{f.entidad}</Link> : f.entidad}
                            <div className="note">{f.titulo}</div>
                          </td>
                          <td>{TIPOS_VENTA[f.tipo] ?? f.tipo}</td>
                          <td>{fecha(f.ganada_en)}</td>
                          <td>{f.pago_recibido ? fecha(f.pago_recibido) : "—"}</td>
                          <td className="money">{cop(f.valor_mensual)}</td>
                          <td className="money">{cop(f.valor_implementacion)}</td>
                          <td className="money">
                            <b>{cop(f.total)}</b>
                            <div className="note">{f.detalle}</div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot>
                      <tr>
                        <td colSpan={6}>Total {nombre(c.id)}</td>
                        <td className="money">{cop(c.total)}</td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
                </>
              )}
            </Paginada>
          </div>
        ))}
      </Panel>

      {pendientes.length > 0 && (
        <Panel titulo="Ganadas esperando el pago del cliente" color="adm">
          <p className="note" style={{ marginTop: 0 }}>
            Se liquidan en el mes siguiente a la fecha de pago.{puedeAprobar ? " Marque aquí la fecha en que el cliente pagó el primer mes." : " El gerente comercial marca el pago cuando llegue."}
          </p>
          <Paginada filas={pendientes}>
            {(visibles) => (
              <>
              <div className="tabla-scroll">
                <table className="tabla-pronostico">
                  <thead>
                    <tr>
                      <th>Comercial</th>
                      <th>Entidad</th>
                      <th>Ganada</th>
                      <th>Comisión</th>
                      {puedeAprobar && <th>Pago recibido el</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {visibles.map((f) => (
                      <tr key={f.oportunidad_id ?? f.titulo}>
                        <td>{nombre(f.perfil_id)}</td>
                        <td>
                          {f.oportunidad_id ? <Link to={`/oportunidades/${f.oportunidad_id}`}>{f.entidad}</Link> : f.entidad}
                          <div className="note">{TIPOS_VENTA[f.tipo] ?? f.tipo}</div>
                        </td>
                        <td>{fecha(f.ganada_en)}</td>
                        <td className="money">{cop(f.total)}</td>
                        {puedeAprobar && (
                          <td>
                            <MarcarPago entidad={f.entidad} onMarcar={(dia) => marcarPago(f, dia)} />
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              </>
            )}
          </Paginada>
        </Panel>
      )}
      <p className="note">
        Los porcentajes se cambian en <Link to="/configuracion">Configuración › Comisiones</Link>. Una liquidación cerrada guarda los valores de ese momento.
      </p>
    </>
  );
}
