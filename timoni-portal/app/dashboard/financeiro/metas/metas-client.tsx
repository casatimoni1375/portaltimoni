"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { mesesDisponiveis, totaisPorLoja, type MetasLinha, type MetasLoja } from "@/lib/metas";

type Dados = { fechamento: MetasLinha[]; empresas: MetasLinha[]; equipeAraras: MetasLinha[]; equipeRioClaro: MetasLinha[]; observacoes: MetasLinha[]; diario: MetasLinha[]; lidoEm: string };

// Cores definidas pela Ciça (05/12/2026) e design system Casa Timoni.
const BATEU = "#9AA6CE", ABAIXO = "#FFE89A", AZUL = "#102A83", VERMELHO = "#BD3438";
const LOJAS = [
  { loja: "Araras (CT)", titulo: "Araras (CT)", curto: "Araras" },
  { loja: "Rio Claro (MCR e RODINI)", titulo: "Rio Claro (MCR e RODINI)", curto: "Rio Claro" },
  { loja: "Online", titulo: "Online", curto: "Online" },
];

const reais = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL", maximumFractionDigits: 0 });
const inteiro = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 0 });
const porcento = new Intl.NumberFormat("pt-BR", { style: "percent", minimumFractionDigits: 1, maximumFractionDigits: 1 });
const pct = (v: number | null | undefined) => v == null || !Number.isFinite(v) ? "—" : porcento.format(v);
const sinal = (v: number | null | undefined) => v == null || !Number.isFinite(v) ? "—" : `${v > 0 ? "+" : ""}${porcento.format(v)}`;
const mil = (v: number | null | undefined) => v == null || !Number.isFinite(v) ? "—" : Math.abs(v) >= 1000 ? `R$ ${(v / 1000).toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })} mil` : reais.format(v);
const curto = (v: number | null | undefined) => v == null || !Number.isFinite(v) ? "—" : Math.abs(v) >= 1000 ? `${Math.round(v / 1000).toLocaleString("pt-BR")} mil` : inteiro.format(v);
const num = (v: unknown) => typeof v === "number" ? v : 0;

export default function MetasClient() {
  const [dados, setDados] = useState<Dados | null>(null);
  const [erro, setErro] = useState("");
  const [carregando, setCarregando] = useState(true);
  const [mes, setMes] = useState<string>("");

  async function carregar() {
    setCarregando(true); setErro("");
    try {
      const resposta = await fetch("/api/financeiro/metas", { cache: "no-store" });
      const corpo = await resposta.json();
      if (!resposta.ok) throw new Error(corpo?.error || "Não foi possível ler a planilha de metas.");
      setDados(corpo as Dados);
    } catch (e) { setErro(e instanceof Error ? e.message : "Não foi possível ler a planilha de metas."); }
    finally { setCarregando(false); }
  }
  useEffect(() => { void carregar(); }, []);

  const meses = useMemo(() => dados ? mesesDisponiveis(dados.fechamento) : [], [dados]);
  const mesAtual = mes && meses.includes(mes) ? mes : meses[meses.length - 1] ?? "";
  const mesAnterior = meses[meses.indexOf(mesAtual) - 1] ?? null;
  const lojas = useMemo(() => dados ? totaisPorLoja(dados.fechamento) : [], [dados]);

  return <div className="ct-metas">
    <header className="ct-metas-topo">
      <div>
        <div className="ct-metas-trilha">Financeiro</div>
        <h1>Metas{mesAtual ? ` · ${mesAtual}` : ""}</h1>
      </div>
      <div className="ct-metas-acoes">
        <label>Mês <select value={mesAtual} onChange={e => setMes(e.target.value)} disabled={!meses.length} aria-label="Mês do fechamento">
          {[...meses].reverse().map(m => <option key={m} value={m}>{m}</option>)}
        </select></label>
        <button type="button" className="bg-blue-800 text-white" onClick={() => void carregar()} disabled={carregando}>{carregando ? "Atualizando" : "Atualizar"}</button>
      </div>
    </header>

    {erro && <div className="ct-metas-erro" role="alert">{erro}</div>}
    {!erro && carregando && !dados && <div className="ct-metas-vazio" role="status">Carregando…</div>}

    {dados && mesAtual && <>
      <section className="ct-metas-cartoes" aria-label="Lojas">
        {LOJAS.map(item => <CartaoLoja key={item.loja} titulo={item.titulo} r={lojas.find(l => l.mes === mesAtual && l.loja === item.loja)} />)}
      </section>

      <Painel titulo="% da meta por loja e linha" legenda="pct">
        <Colunas aria="Percentual da meta de cada loja e linha" refGlobal={1} minMax={1.15}
          cats={dados.fechamento.filter(r => r.mes === mesAtual).map(r => {
            const p = num(r.meta) ? num(r.realizado) / num(r.meta) : 0;
            const curtoLoja = LOJAS.find(l => l.loja === r.loja)?.curto ?? String(r.loja);
            return { rotulo: `${curtoLoja}\n${r.linha ?? ""}`, dica: `${curtoLoja} · ${r.linha}: ${pct(p)} · ${mil(num(r.realizado))} de ${mil(num(r.meta))}`, valores: [barraPct(p)] };
          })} />
      </Painel>

      <div className="ct-metas-dois">
        <Painel titulo="Equipe Araras (CT)" legenda="pct"><Equipe linhas={dados.equipeAraras} mes={mesAtual} /></Painel>
        <Painel titulo="Equipe Rio Claro (MCR e RODINI)" legenda="pct"><Equipe linhas={dados.equipeRioClaro} mes={mesAtual} /></Painel>
      </div>

      <Painel titulo="Mês anterior x mês do fechamento" legenda="evolucao" mesAnterior={mesAnterior} mesAtual={mesAtual}>
        <Colunas aria="Realizado no mês anterior e no mês do fechamento por loja, com a meta do mês"
          cats={LOJAS.map(l => lojas.find(r => r.mes === mesAtual && r.loja === l.loja)).filter((r): r is MetasLoja => !!r).map(r => ({
            rotulo: LOJAS.find(l => l.loja === r.loja)?.curto ?? r.loja, ref: r.meta,
            dica: `${r.loja} · ${r.mesAnterior ? `${r.mesAnterior}: ${mil(r.realizadoAnterior)} · ` : ""}${r.mes}: ${mil(r.realizado)} · meta ${mil(r.meta)}`,
            valores: [
              { v: r.realizadoAnterior ?? 0, cor: BATEU, texto: r.mesAnterior ? curto(r.realizadoAnterior) : "—" },
              { v: r.realizado, cor: ABAIXO, contorno: AZUL, texto: curto(r.realizado), forte: true },
            ],
          }))} />
      </Painel>

      <Empresas linhas={dados.empresas} mes={mesAtual} mesAnterior={mesAnterior} />

      <Painel titulo="Observações do mês">
        <Observacoes linhas={dados.observacoes.filter(r => r.mes === mesAtual && r.registro)} />
      </Painel>

      <Painel titulo="Parcial diária"><Parcial linhas={dados.diario} /></Painel>
    </>}
    {dados && !mesAtual && <div className="ct-metas-vazio">Nenhum fechamento lançado na planilha.</div>}
  </div>;
}

type Valor = { v: number; cor: string; contorno?: string; texto: string; forte?: boolean };
type Categoria = { rotulo: string; dica?: string; ref?: number | null; valores: Valor[] };
const barraPct = (p: number): Valor => p >= 1 ? { v: p, cor: BATEU, texto: pct(p), forte: true } : { v: p, cor: ABAIXO, contorno: AZUL, texto: pct(p), forte: true };

function Painel({ titulo, children, legenda, mesAnterior, mesAtual }: { titulo: string; children: React.ReactNode; legenda?: "pct" | "evolucao"; mesAnterior?: string | null; mesAtual?: string }) {
  return <section className="ct-metas-painel">
    <h2>{titulo}</h2>
    {legenda === "pct" && <ul className="ct-metas-legenda"><li><i style={{ background: BATEU }} />Bateu a meta</li><li><i style={{ background: ABAIXO, boxShadow: `inset 0 0 0 1px ${AZUL}` }} />Abaixo da meta</li><li><i className="linha" style={{ borderTopColor: VERMELHO }} />100%</li></ul>}
    {legenda === "evolucao" && <ul className="ct-metas-legenda"><li><i style={{ background: BATEU }} />{mesAnterior ?? "Mês anterior"}</li><li><i style={{ background: ABAIXO, boxShadow: `inset 0 0 0 1px ${AZUL}` }} />{mesAtual}</li><li><i className="linha" style={{ borderTopColor: VERMELHO }} />Meta</li></ul>}
    {children}
  </section>;
}

function CartaoLoja({ titulo, r }: { titulo: string; r?: MetasLoja }) {
  if (!r) return <article className="ct-metas-cartao"><h2>{titulo}</h2><div className="ct-metas-vazio">Sem lançamento neste mês.</div></article>;
  const bateu = (r.pct ?? 0) >= 1;
  return <article className="ct-metas-cartao">
    <h2>{titulo}</h2>
    <div className="ct-metas-grande">{pct(r.pct)}<small>da meta</small></div>
    <span className={`ct-metas-selo ${bateu ? "ok" : "abaixo"}`}>{bateu ? "Acima da meta" : "Abaixo da meta"}</span>
    <dl>
      <dt>Realizado</dt><dd>{mil(r.realizado)}</dd>
      <dt>Meta</dt><dd>{mil(r.meta)}</dd>
      {!bateu && <><dt>Faltou</dt><dd className="baixa">{mil(r.falta)}</dd></>}
      <dt>Nº de vendas</dt><dd>{inteiro.format(r.vendas)}</dd>
      <dt>Ticket médio</dt><dd>{r.ticket ? reais.format(r.ticket) : "—"}</dd>
      {r.mesAnterior && <><dt>Vs {r.mesAnterior}</dt><dd className={(r.variacao ?? 0) >= 0 ? "alta" : "baixa"}>{sinal(r.variacao)}</dd></>}
    </dl>
  </article>;
}

function Equipe({ linhas, mes }: { linhas: MetasLinha[]; mes: string }) {
  const itens = linhas.filter(r => r.mes === mes && r.colaborador).map(r => {
    const p = num(r.meta) ? num(r.realizado) / num(r.meta) : 0;
    const nome = `${r.colaborador}${r.linha === "Vendas internas" ? " (VI)" : ""}`;
    return { rotulo: nome, p, dica: `${nome}: ${pct(p)} · ${mil(num(r.realizado))} de ${mil(num(r.meta))}${num(r.vendas) ? ` · ${inteiro.format(num(r.vendas))} vendas` : ""}${r.obs ? ` · ${r.obs}` : ""}` };
  }).sort((a, b) => b.p - a.p);
  if (!itens.length) return <div className="ct-metas-vazio">Sem lançamento da equipe neste mês.</div>;
  return <Colunas aria="Percentual da meta individual de cada colaborador" refGlobal={1} minMax={1.15}
    cats={itens.map(i => ({ rotulo: i.rotulo, dica: i.dica, valores: [barraPct(i.p)] }))} />;
}

function Empresas({ linhas, mes, mesAnterior }: { linhas: MetasLinha[]; mes: string; mesAnterior: string | null }) {
  const atual = linhas.find(r => r.mes === mes);
  const anterior = mesAnterior ? linhas.find(r => r.mes === mesAnterior) : undefined;
  return <Painel titulo="Rio Claro: RODINI x MCR" legenda="evolucao" mesAnterior={mesAnterior} mesAtual={mes}>
    {!atual ? <div className="ct-metas-vazio">Sem lançamento das empresas neste mês.</div> : <>
      <div className="ct-metas-frase">{num(atual.rodini) >= num(atual.mcr) ? "RODINI" : "MCR"} faturou mais · diferença de <b>{mil(Math.abs(num(atual.diferenca)))}</b> (<b>{pct(Math.abs(num(atual.dif_pct)))}</b> do total de Rio Claro)</div>
      <Colunas aria="Faturamento da RODINI e da MCR no mês anterior e no mês do fechamento" altura={200}
        cats={([["RODINI", "rodini"], ["MCR", "mcr"]] as const).map(([rotulo, campo]) => {
          const va = anterior ? num(anterior[campo]) : null, vm = num(atual[campo]);
          return { rotulo, dica: `${rotulo} · ${mesAnterior ? `${mesAnterior}: ${mil(va)} · ` : ""}${mes}: ${mil(vm)}`,
            valores: [{ v: va ?? 0, cor: BATEU, texto: va == null ? "—" : curto(va) }, { v: vm, cor: ABAIXO, contorno: AZUL, texto: curto(vm), forte: true }] };
        })} />
    </>}
  </Painel>;
}

function Observacoes({ linhas }: { linhas: MetasLinha[] }) {
  if (!linhas.length) return <div className="ct-metas-vazio">Nenhuma observação registrada para este mês.</div>;
  return <ul className="ct-metas-obs">{linhas.map((r, i) => <li key={i}><span>{r.loja}{r.tipo ? ` · ${r.tipo}` : ""}</span>{String(r.registro)}</li>)}</ul>;
}

function Parcial({ linhas }: { linhas: MetasLinha[] }) {
  const validas = linhas.filter(r => r.loja);
  if (!validas.length) return <div className="ct-metas-vazio">Nenhuma parcial diária registrada ainda.</div>;
  const ultima = validas[validas.length - 1].data_email;
  const dia = validas.filter(r => r.data_email === ultima);
  return <>
    <div className="ct-metas-frase">Parcial de {String(ultima ?? "—")}</div>
    <div className="ct-metas-tabela"><table>
      <thead><tr><th>Loja</th><th>Linha</th><th>Realizado</th><th>Meta</th><th>% feito</th><th>% esperado</th><th>Situação</th></tr></thead>
      <tbody>{dia.map((r, i) => {
        const feito = num(r.meta) ? num(r.realizado) / num(r.meta) : null;
        return <tr key={i}><td>{r.loja}</td><td>{r.linha ?? "—"}</td><td>{mil(num(r.realizado))}</td><td>{mil(num(r.meta))}</td><td>{pct(feito)}</td><td>{pct(typeof r.pct_deveria === "number" ? r.pct_deveria : null)}</td><td>{r.situacao ?? "—"}</td></tr>;
      })}</tbody>
    </table></div>
  </>;
}

/** Gráfico de colunas (agrupadas) em SVG, com rótulo de valor e dica ao passar o mouse/tocar. */
function Colunas({ cats, aria, refGlobal, minMax = 0, altura = 240 }: { cats: Categoria[]; aria: string; refGlobal?: number; minMax?: number; altura?: number }) {
  const caixa = useRef<HTMLDivElement>(null);
  const [largura, setLargura] = useState(640);
  const [dica, setDica] = useState<{ texto: string; x: number; y: number } | null>(null);
  useEffect(() => {
    const el = caixa.current; if (!el) return;
    const obs = new ResizeObserver(([e]) => setLargura(Math.max(280, Math.round(e.contentRect.width))));
    obs.observe(el); return () => obs.disconnect();
  }, []);
  if (!cats.length) return <div className="ct-metas-vazio">Sem lançamento neste mês.</div>;

  const W = largura, n = cats.length, series = Math.max(...cats.map(c => c.valores.length), 1);
  const linhas = cats.map(c => c.rotulo.split("\n"));
  const maiorLinha = Math.max(...linhas.flat().map(l => l.length));
  const passoBruto = (W - 20) / n;
  const girar = maiorLinha * 9.5 > passoBruto - 8;
  const maiorGirado = Math.max(...cats.map(c => c.rotulo.replace(/\n/g, " · ").length)) * 8.5;
  const esq = girar ? Math.min(Math.ceil(maiorGirado * 0.79) - passoBruto / 2 + 10, 140) : 10;
  const passo = (W - Math.max(10, esq) - 10) / n, banda = passo * 0.72, sub = banda / series;
  const base = girar ? Math.min(Math.ceil(maiorGirado * 0.62) + 24, 170) : 16 + Math.max(...linhas.map(l => l.length)) * 20;
  const topo = 30, H = topo + altura + base, inicio = Math.max(10, esq);
  const maximo = Math.max(minMax, refGlobal ?? 0, ...cats.flatMap(c => [...c.valores.map(v => v.v), c.ref ?? 0])) * 1.1 || 1;
  const y = (v: number) => topo + altura - (Math.max(0, v) / maximo) * altura;

  return <div className="ct-metas-grafico" ref={caixa} onPointerLeave={() => setDica(null)}>
    <svg viewBox={`0 0 ${W} ${H}`} width="100%" height={H} role="img" aria-label={aria}>
      <line x1={4} x2={W - 4} y1={y(0)} y2={y(0)} stroke="#c9cfe0" />
      {cats.map((c, i) => {
        const x0 = inicio + i * passo + (passo - banda) / 2;
        return <g key={`${c.rotulo}-${i}`} onPointerMove={e => { const b = caixa.current?.getBoundingClientRect(); if (b) setDica({ texto: c.dica ?? c.rotulo, x: e.clientX - b.left, y: e.clientY - b.top }); }}>
          <rect x={inicio + i * passo} width={passo} y={topo} height={altura} fill="transparent" />
          {c.valores.map((v, j) => {
            const x = x0 + j * sub + sub * 0.06, w = sub * 0.88;
            return <g key={j}>
              <rect x={x} width={w} y={y(v.v)} height={Math.max(0, y(0) - y(v.v))} rx={3} fill={v.cor} stroke={v.contorno} strokeWidth={v.contorno ? 1.2 : 0} />
              <text className={v.forte ? "valor" : "sub"} x={x + w / 2} y={y(v.v) - 8} textAnchor="middle">{v.texto}</text>
            </g>;
          })}
          {c.ref != null && <line x1={x0 - 6} x2={x0 + banda + 6} y1={y(c.ref)} y2={y(c.ref)} stroke={VERMELHO} strokeWidth={3} strokeDasharray="9 5" />}
          {girar
            ? <text className="rotulo" transform={`translate(${x0 + banda / 2},${y(0) + 18}) rotate(-38)`} textAnchor="end">{c.rotulo.replace(/\n/g, " · ")}</text>
            : <text className="rotulo" x={x0 + banda / 2} y={y(0) + 24} textAnchor="middle">{linhas[i].map((l, k) => <tspan key={k} x={x0 + banda / 2} dy={k ? 20 : 0}>{l}</tspan>)}</text>}
        </g>;
      })}
      {refGlobal != null && <>
        <line x1={4} x2={W - 4} y1={y(refGlobal)} y2={y(refGlobal)} stroke={VERMELHO} strokeWidth={3} strokeDasharray="9 5" />
      </>}
    </svg>
    {dica && <div className="ct-metas-dica" style={{ left: Math.max(0, Math.min(dica.x + 12, W - 260)), top: Math.max(0, dica.y - 44) }}>{dica.texto}</div>}
  </div>;
}

