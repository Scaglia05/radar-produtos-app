// Motor de cálculo no aparelho: porte de precificacao.py, semaforo.py e da leitura de parametros.py.
//
// O Python é a referência; o teste de paridade compara os dois resultado a resultado e texto a texto.
// Por isso as contas seguem a MESMA ordem de operações (somas em ponto flutuante não são
// associativas) e os textos são cópias exatas.
//
// Nenhuma taxa fica neste arquivo: ele é publicado, e os números da empresa não podem ser.
// Todo parâmetro chega como argumento, no mesmo formato de parametros.json.
(function () {
  "use strict";

  // Limites de entrada iguais aos do Python; não são taxas de ninguém.
  const MARGEM_MAX = 0.9;
  const DEVOLUCAO_MAX = 0.9;

  // Mesma separação do Python: entrada inválida e tabela de parâmetros inválida.
  class ErroEntrada extends Error {
    constructor(msg) { super(msg); this.name = "ErroEntrada"; }
  }
  class ErroParametros extends Error {
    constructor(msg) { super(msg); this.name = "ErroParametros"; }
  }

  const tem = (obj, chave) => Object.prototype.hasOwnProperty.call(obj, chave);

  // ---------------------------------------------------------------- formatação

  // toFixed não serve sozinho: no empate exato ele sobe (0,125 -> 0.13) e o Python vai para o
  // par (0.12). Em duas casas, o empate exato só existe nos múltiplos ímpares de 1/8.
  function fixo2(v) {
    // O Python mantém o sinal do zero negativo; o toFixed o perde.
    if (Object.is(v, -0)) return "-0.00";
    const a = Math.abs(v);
    const empate = Number.isInteger(a * 8) && !Number.isInteger(a * 4);
    // Acima de 1e21 o toFixed passa a notação científica; o double já é inteiro.
    if (!empate) return a < 1e21 ? v.toFixed(2) : (v < 0 ? "-" : "") + BigInt(a).toString() + ".00";
    // BigInt evita que o x100 introduza erro antes de decidir o par.
    let centavos = (BigInt(a * 8) * 25n) / 2n;
    if (centavos % 2n) centavos += 1n;
    return (v < 0 ? "-" : "") + (centavos / 100n) + "." + String(centavos % 100n).padStart(2, "0");
  }

  function brl(v) {
    const [inteiro, decimais] = fixo2(v).split(".");
    return "R$ " + inteiro.replace(/\B(?=(\d{3})+$)/g, ".") + "," + decimais;
  }

  const pct = (v) => fixo2(v * 100).replace(".", ",") + "%";
  // Formato "{:.2%}" das mensagens de erro do Python, com ponto decimal.
  const pctPonto = (v) => fixo2(v * 100) + "%";

  // Compara em centavos, como o Python: fração de centavo não tira o verde.
  const centavos = (v) => Number(fixo2(v + 1e-9));

  // ---------------------------------------------------------------- parâmetros

  function taxa(bruto, nome) {
    // Só número finito: um texto digitado no aparelho não pode virar taxa por conversão implícita.
    if (!bruto || typeof bruto.valor !== "number" || !Number.isFinite(bruto.valor)
        || bruto.vigencia === undefined || bruto.fonte === undefined) {
      throw new ErroParametros(`parametros.json: campo '${nome}' malformado`);
    }
    return { valor: bruto.valor, vigencia: String(bruto.vigencia), fonte: String(bruto.fonte) };
  }

  function lerParametros(dados) {
    if (!dados || !dados.gerais || !dados.semaforo || !dados.canais) {
      throw new ErroParametros("parametros.json: faltam as seções gerais, semaforo ou canais");
    }
    const g = dados.gerais;
    const p = {
      custo_fixo: taxa(g.custo_fixo_pct, "custo_fixo_pct"),
      simples: taxa(g.simples_pct, "simples_pct"),
      comissao: taxa(g.comissao_pct, "comissao_pct"),
      encargos_comissao: taxa(g.encargos_comissao_pct, "encargos_comissao_pct"),
      margem_referencia: taxa(g.margem_referencia, "margem_referencia"),
      devolucao: taxa(g.devolucao_pct, "devolucao_pct"),
    };
    const m = p.margem_referencia.valor;
    if (!(0 <= m && m < 1 - p.custo_fixo.valor - p.simples.valor)) {
      throw new ErroParametros("parametros.json: margem_referencia + custo fixo + Simples devem somar menos de 100%");
    }
    if (!(0 <= p.devolucao.valor && p.devolucao.valor < 1)) {
      throw new ErroParametros("parametros.json: devolucao_pct deve estar entre 0 e 1");
    }
    const s = dados.semaforo;
    p.margem_alvo_padrao = taxa(s.margem_alvo_padrao, "margem_alvo_padrao");
    p.piso_r = taxa(s.piso_r, "piso_r");
    p.criterio_verde = String(s.criterio_verde && s.criterio_verde.valor);
    if (p.criterio_verde !== "resultado_r" && p.criterio_verde !== "resultado_pct") {
      throw new ErroParametros("parametros.json: criterio_verde deve ser 'resultado_r' ou 'resultado_pct'");
    }
    p.canais = dados.canais;
    p.comissao_efetiva_pct = p.comissao.valor * (1 + p.encargos_comissao.valor);
    return p;
  }

  // Não depende das taxas da empresa: a tela lista os canais antes de elas serem informadas.
  function listaCanais(canais) {
    return Object.entries(canais).map(([chave, c]) => {
      const tabela = c.taxa_por_parcela;
      return { canal: chave, nome: c.nome, parcelado: tabela != null, max_parcelas: tabela ? tabela.valor.length : 1 };
    });
  }

  function padroes(dados) {
    const p = lerParametros(dados);
    return {
      margem_alvo: p.margem_alvo_padrao.valor,
      margem_referencia: p.margem_referencia.valor,
      devolucao_pct: p.devolucao.valor,
      comissao_efetiva_pct: p.comissao_efetiva_pct,
    };
  }

  function taxaCanal(p, canal, parcelas) {
    // hasOwnProperty: "constructor" e "__proto__" passam no padrão do nome e não são canais.
    if (!tem(p.canais, canal)) {
      const eco = Array.from(String(canal)).slice(0, 32).join("");
      throw new ErroEntrada(`Canal '${eco}' inválido. Canais aceitos: ${Object.keys(p.canais).join(", ")}.`);
    }
    const c = p.canais[canal];
    const fixa = taxa(c.taxa_fixa_r, `${canal}.taxa_fixa_r`);
    const tabela = c.taxa_por_parcela;
    if (tabela == null) {
      return { canal, nome: c.nome, pct: taxa(c.taxa_pct, `${canal}.taxa_pct`), fixa, parcelas: null };
    }
    const n = tabela.valor.length;
    if (!Number.isInteger(parcelas) || parcelas < 1 || parcelas > n) {
      throw new ErroEntrada(`Parcelas = ${parcelas} inválido para ${c.nome}: aceite de 1 a ${n}.`);
    }
    const daParcela = taxa({ valor: tabela.valor[parcelas - 1], vigencia: tabela.vigencia, fonte: tabela.fonte },
      `${canal}.taxa_por_parcela`);
    return { canal, nome: c.nome, pct: daParcela, fixa, parcelas };
  }

  // ---------------------------------------------------------------- precificação

  function numero(nome, valor) {
    if (typeof valor !== "number" || !Number.isFinite(valor)) {
      throw new ErroEntrada(`${nome} deve ser um número finito.`);
    }
    return valor;
  }

  // Entradas finitas mas enormes estouram para infinito nas contas; sem isto sairia "R$ NaN".
  function finitos(valores) {
    const ruins = Object.keys(valores).filter((k) => !Number.isFinite(valores[k]));
    if (ruins.length) {
      throw new ErroEntrada("Valores grandes demais para calcular (" + ruins.join(", ")
        + " não é um número finito). Reduza custo, preço ou frete.");
    }
  }

  function validarFrete(frete) {
    const v = numero("Frete", frete);
    if (v < 0) throw new ErroEntrada("Frete não pode ser negativo.");
    return v;
  }

  function validarPreco(preco) {
    const v = numero("Preço de venda", preco);
    if (v <= 0) throw new ErroEntrada("Preço de venda deve ser maior que zero.");
    return v;
  }

  function base(p, e) {
    const custo = numero("Custo", e.custo);
    const margem = numero("Margem-alvo", e.margem == null ? p.margem_alvo_padrao.valor : e.margem);
    if (custo <= 0) throw new ErroEntrada("Custo deve ser maior que zero.");
    if (!(0 <= margem && margem <= MARGEM_MAX)) {
      // Única diferença de texto em relação ao Python: o exemplo numérico de lá coincide com uma
      // margem da empresa, e este arquivo é publicado.
      throw new ErroEntrada(`Margem-alvo deve estar entre 0 e ${MARGEM_MAX}.`);
    }
    const dev = numero("Devolução", e.devolucao_pct == null ? p.devolucao.valor : e.devolucao_pct);
    if (!(0 <= dev && dev <= DEVOLUCAO_MAX)) {
      throw new ErroEntrada(`Devolução deve estar entre 0 e ${DEVOLUCAO_MAX} (ex.: 0.05 = 5%).`);
    }

    const cf = p.custo_fixo.valor, simples = p.simples.valor;
    const soma = cf + simples + margem;
    if (soma >= 1) {
      throw new ErroEntrada(`Custo fixo + Simples + margem-alvo somam ${pctPonto(soma)} (>= 100%): `
        + "não existe preço de balcão que cubra esses percentuais.");
    }
    const precoRefMeta = custo / (1 - soma);
    const meta = precoRefMeta * margem;

    let cfR, origem, mRef = null, precoRefCf = null;
    if (e.custo_fixo_r == null) {
      mRef = p.margem_referencia.valor;
      precoRefCf = custo / (1 - cf - simples - mRef);
      cfR = precoRefCf * cf;
      origem = "referencia";
    } else {
      cfR = numero("Custo fixo em R$", e.custo_fixo_r);
      if (cfR < 0) throw new ErroEntrada("Custo fixo em R$ não pode ser negativo.");
      origem = "informado";
    }

    const comPct = e.comissao ? p.comissao_efetiva_pct : 0;
    const d = 1 - simples - comPct - dev;
    if (d <= 0) {
      throw new ErroEntrada(`Simples + comissão + devolução somam ${pctPonto(1 - d)} (>= 100%): nenhum preço cobre o balcão.`);
    }
    const precoBalcao = (custo + cfR + meta) / d;
    finitos({ preco_balcao: precoBalcao, resultado_r: meta, custo_fixo_r: cfR });
    return {
      custo, margem, preco_ref_meta: precoRefMeta, resultado_r: meta, custo_fixo_r: cfR,
      custo_fixo_origem: origem, margem_referencia: mRef, preco_ref_custo_fixo: precoRefCf,
      comissao_pct: comPct, devolucao_pct: dev, preco_balcao: precoBalcao, comissao_r: precoBalcao * comPct,
    };
  }

  function denominador(p, b, t) {
    const d = 1 - p.simples.valor - t.pct.valor - b.comissao_pct - b.devolucao_pct;
    if (d <= 0) {
      throw new ErroEntrada(`Simples (${pctPonto(p.simples.valor)}) + taxa de ${t.nome} (${pctPonto(t.pct.valor)}) `
        + `+ comissão (${pctPonto(b.comissao_pct)}) + devolução (${pctPonto(b.devolucao_pct)}) `
        + "somam 100% ou mais: nenhum preço cobre o canal.");
    }
    return d;
  }

  const precoParaResultado = (p, b, t, frete, resultado) =>
    (b.custo + b.custo_fixo_r + t.fixa.valor + frete + resultado) / denominador(p, b, t);

  // Valores padrão iguais aos dos argumentos do Python. null não vira padrão em frete e parcelas:
  // lá também é erro.
  function completar(e) {
    return { ...e, frete: e.frete === undefined ? 0 : e.frete, parcelas: e.parcelas === undefined ? 1 : e.parcelas };
  }

  function dre(p, e) {
    const preco = validarPreco(e.preco_venda);
    const frete = validarFrete(e.frete);
    const b = base(p, e);
    const t = taxaCanal(p, e.canal, e.parcelas);
    denominador(p, b, t); // falha cedo se o canal for inviável com estes parâmetros

    // A ordem das chaves define a ordem da soma e das linhas na tela.
    const linhas = {
      simples: preco * p.simples.valor,
      custo_fixo: b.custo_fixo_r,
      taxa_canal: preco * t.pct.valor,
      taxa_fixa: t.fixa.valor,
      frete,
      comissao: preco * b.comissao_pct,
      devolucao: preco * b.devolucao_pct,
      custo: b.custo,
    };
    const resultado = preco - Object.values(linhas).reduce((s, v) => s + v, 0);
    const d = {
      canal: t, preco, base: b, frete, linhas, resultado_r: resultado, resultado_pct: resultado / preco,
      preco_empate: precoParaResultado(p, b, t, frete, 0),
      preco_meta: precoParaResultado(p, b, t, frete, b.resultado_r),
    };
    finitos({ resultado_r: d.resultado_r, resultado_pct: d.resultado_pct,
      preco_empate: d.preco_empate, preco_meta: d.preco_meta });
    return d;
  }

  // ---------------------------------------------------------------- semáforo e explicação

  const ROTULOS = {
    simples: "Simples Nacional",
    custo_fixo: "custo fixo",
    taxa_canal: "taxa do canal",
    taxa_fixa: "taxa fixa do canal",
    frete: "frete",
    comissao: "comissão do vendedor",
    devolucao: "devolução",
    custo: "custo do produto",
  };

  const REGRA_MELHOR = "maior resultado em R$ ao mesmo preço entre os demais canais, "
    + "excluindo o Balcão (sem taxa, lideraria sempre) e o canal avaliado";

  const origemDe = (t) => `vigência: ${t.vigencia}; fonte: ${t.fonte}`;

  function linhaDominante(d) {
    let chave = null, valor = -Infinity;
    for (const [k, v] of Object.entries(d.linhas)) {
      // ">" estrito: no empate fica a primeira linha, como o max() do Python.
      if (k !== "custo" && v > valor) { chave = k; valor = v; }
    }
    if (valor <= 0) return { linha: null, rotulo: "nenhuma", valor: 0, pct_preco: 0 };
    return { linha: chave, rotulo: ROTULOS[chave], valor, pct_preco: valor / d.preco };
  }

  function cor(p, d) {
    const r = centavos(d.resultado_r);
    if (r <= 0 || r < centavos(p.piso_r.valor)) return "vermelho";
    const alvo = p.criterio_verde === "resultado_pct" ? d.base.margem * d.preco : d.base.resultado_r;
    return r >= centavos(alvo) ? "verde" : "amarelo";
  }

  function textoCustoFixo(p, d) {
    const b = d.base;
    if (b.custo_fixo_origem === "informado") return `custo fixo ${brl(b.custo_fixo_r)} (valor informado na consulta)`;
    return `custo fixo ${brl(b.custo_fixo_r)} = ${pct(p.custo_fixo.valor)} do preço de balcão `
      + `${brl(b.preco_ref_custo_fixo)} na margem de referência ${pct(b.margem_referencia)} `
      + `(${origemDe(p.custo_fixo)}; margem de referência: ${origemDe(p.margem_referencia)}); `
      + "fixo em R$, não muda com a margem-alvo nem com o canal";
  }

  function detalheDre(p, d) {
    const t = d.canal, b = d.base;
    const partes = [
      `Simples ${pct(p.simples.valor)} x ${brl(d.preco)} = ${brl(d.linhas.simples)} (${origemDe(p.simples)})`,
      `taxa ${t.nome} ${pct(t.pct.valor)}` + (t.parcelas ? ` em ${t.parcelas}x` : "")
        + ` = ${brl(d.linhas.taxa_canal)} (${origemDe(t.pct)})`,
    ];
    if (d.linhas.taxa_fixa) partes.push(`taxa fixa ${brl(d.linhas.taxa_fixa)} (${origemDe(t.fixa)})`);
    partes.push(textoCustoFixo(p, d));
    if (d.linhas.frete) partes.push(`frete ${brl(d.linhas.frete)} (valor informado na consulta)`);
    if (d.linhas.comissao) {
      partes.push(`comissão ${brl(d.linhas.comissao)} = ${pct(p.comissao.valor)} x (1 + encargos `
        + `${pct(p.encargos_comissao.valor)}) = ${pct(b.comissao_pct)} do preço deste canal, `
        + `como nas fórmulas de precificação (${origemDe(p.comissao)})`);
    }
    if (d.linhas.devolucao) {
      partes.push(`devolução ${brl(d.linhas.devolucao)} = ${pct(b.devolucao_pct)} do preço `
        + "(valor informado ou padrão)");
    }
    partes.push(`custo do produto ${brl(d.linhas.custo)}`);
    return `A ${brl(d.preco)} em ${t.nome}: ` + partes.join("; ")
      + `. Resultado: ${brl(d.resultado_r)} (${pct(d.resultado_pct)} do preço).`;
  }

  function avisos(d) {
    const b = d.base, saida = [];
    if (b.devolucao_pct === 0) {
      saida.push("Devolução não considerada (0%): informe a taxa de devolução do canal para incluir esse risco.");
    }
    if (b.custo_fixo_origem === "referencia") {
      saida.push(`Custo fixo de ${brl(b.custo_fixo_r)} calculado na margem de referência `
        + `${pct(b.margem_referencia)}; a margem-alvo só muda a meta, não o resultado.`);
    }
    if (b.comissao_pct) {
      saida.push(`Comissão do vendedor como ${pct(b.comissao_pct)} do preço de cada canal (fórmulas de precificação).`);
    }
    return saida;
  }

  function textoMeta(p, d) {
    if (p.criterio_verde === "resultado_pct") return `meta de ${pct(d.base.margem)} sobre o preço`;
    return `meta de ${brl(d.base.resultado_r)} (margem-alvo ${pct(d.base.margem)} sobre o balcão `
      + `de referência ${brl(d.base.preco_ref_meta)}, fórmula de precificação; resultado igual `
      + "em todos os canais)";
  }

  function comparar(p, e) {
    // Erros da entrada valem para todos os canais: sobem antes do laço para não virarem "ignorados".
    validarPreco(e.preco_venda);
    validarFrete(e.frete);
    base(p, e);
    const dres = [], ignorados = [];
    for (const canal of Object.keys(p.canais)) {
      try {
        dres.push(dre(p, { ...e, canal }));
      } catch (erro) {
        if (!(erro instanceof ErroEntrada)) throw erro;
        ignorados.push({ canal, motivo: erro.message });
      }
    }
    // Ordenação estável: no empate vale a ordem da tabela, como no Python.
    dres.sort((a, c) => c.resultado_r - a.resultado_r);
    return { dres, ignorados };
  }

  function avaliarLido(p, e) {
    const d = dre(p, e);
    const semaforo = cor(p, d);
    const dom = linhaDominante(d);
    const texto = [detalheDre(p, d)];
    let melhor = null, folgaPreco = null, folgaFrete = null;
    const txtDom = dom.linha === null
      ? "Nenhuma linha de custo além do custo do produto pesa no preço."
      : `A linha que mais consome o preço, fora o custo do produto, é ${dom.rotulo}: `
        + `${brl(dom.valor)} (${pct(dom.pct_preco)} do preço).`;

    if (semaforo === "vermelho") {
      const motivo = centavos(d.resultado_r) <= 0
        ? `resultado ${brl(d.resultado_r)} <= 0`
        : `resultado ${brl(d.resultado_r)} abaixo do piso de ${brl(p.piso_r.valor)} (${origemDe(p.piso_r)})`;
      texto.push(`NÃO COMPENSA: ${motivo}. ${txtDom} `
        + `Preço mínimo para empatar em ${d.canal.nome}: ${brl(d.preco_empate)}; `
        + `para a meta: ${brl(d.preco_meta)}.`);
    } else if (semaforo === "amarelo") {
      const aumento = d.preco_meta - d.preco;
      texto.push(`POSITIVO, MAS ABAIXO DA META: ${brl(d.resultado_r)} contra ${textoMeta(p, d)}. `
        + `Preço necessário para a meta em ${d.canal.nome}: ${brl(d.preco_meta)} `
        + `(+${brl(aumento)}, ${pct(aumento / d.preco)} sobre o preço atual). `
        + `Empate em ${brl(d.preco_empate)}. Competitividade desse preço não avaliada: `
        + "nenhum preço de concorrente foi informado.");
    } else {
      const outros = comparar(p, e).dres.filter((x) => x.canal.canal !== "balcao" && x.canal.canal !== d.canal.canal);
      // O verde admite diferença abaixo de meio centavo; a folga nunca é negativa.
      folgaPreco = Math.max(0, d.preco - d.preco_meta);
      folgaFrete = Math.max(0, d.resultado_r - d.base.resultado_r);
      let txtMelhor = "não há outro canal válido para comparar com estes parâmetros. ";
      if (outros.length) {
        const m = outros[0];
        melhor = { canal: m.canal.canal, nome: m.canal.nome, resultado_r: m.resultado_r,
          preco_meta: m.preco_meta, regra: REGRA_MELHOR };
        txtMelhor = `ao preço de ${brl(d.preco)}, pela regra "${REGRA_MELHOR}", o canal é `
          + `${m.canal.nome} (${brl(m.resultado_r)}, ${pct(m.resultado_pct)} do preço; `
          + `preço de meta lá: ${brl(m.preco_meta)}). `;
      }
      texto.push(`COMPENSA: resultado ${brl(d.resultado_r)} atinge a ${textoMeta(p, d)} `
        + `e o piso de ${brl(p.piso_r.valor)}. Como aplicar: ${txtMelhor}`
        + `Em ${d.canal.nome}, o preço de meta é ${brl(d.preco_meta)}: há folga de `
        + `${brl(folgaPreco)} para desconto no preço (${pct(folgaPreco / d.preco_meta)} sobre o `
        + `preço de meta) ou de ${brl(folgaFrete)} para absorver frete grátis, mantendo a meta.`);
    }

    const av = avisos(d);
    if (av.length) texto.push("Premissas: " + av.join(" "));

    const b = d.base;
    return {
      canal: d.canal.canal,
      nome_canal: d.canal.nome,
      preco_venda: d.preco,
      parcelas: d.canal.parcelas,
      dre: Object.fromEntries(Object.entries(d.linhas).map(
        ([k, v]) => [k, { rotulo: ROTULOS[k], valor: v, pct_preco: v / d.preco }])),
      preco_balcao: b.preco_balcao,
      meta_r: b.resultado_r,
      resultado_r: d.resultado_r,
      resultado_pct: d.resultado_pct,
      preco_empate: d.preco_empate,
      preco_meta: d.preco_meta,
      semaforo,
      linha_dominante: dom,
      melhor_canal: melhor,
      explicacao: texto.join(" "),
      margem_alvo: b.margem,
      margem_referencia: b.margem_referencia,
      custo_fixo_r: b.custo_fixo_r,
      custo_fixo_origem: b.custo_fixo_origem,
      comissao_pct: b.comissao_pct,
      devolucao_pct: b.devolucao_pct,
      avisos: av,
      folga_preco: folgaPreco,
      folga_frete: folgaFrete,
    };
  }

  // Funções públicas: recebem a tabela crua e a validam, como Parametros(dados) no Python.
  const avaliar = (dados, entrada) => avaliarLido(lerParametros(dados), completar(entrada));
  const compararCanais = (dados, entrada) => comparar(lerParametros(dados), completar(entrada));

  const motor = {
    MARGEM_MAX, DEVOLUCAO_MAX, ErroEntrada, ErroParametros,
    brl, pct, centavos, lerParametros, listaCanais, padroes, avaliar, compararCanais,
  };
  // No navegador o script é injetado direto na página; no Node, os testes usam require.
  if (typeof module === "object" && module.exports) module.exports = motor;
  else globalThis.RadarMotor = motor;
})();
