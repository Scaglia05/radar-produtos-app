// Responde no aparelho as rotas da API, no mesmo formato, para a tela ser uma só.
//
// Os parâmetros vêm de fora em duas partes: os públicos (canais), que acompanham o app, e os da
// empresa, que não são publicados. Nenhum deles tem valor padrão aqui.
//
// Descoberta e notícias são lidas dos JSON gerados na publicação (pasta dados/), só leitura.
(function () {
  "use strict";

  const emNode = typeof module === "object" && !!module.exports;
  const motor = emNode ? require("./motor.js") : globalThis.RadarMotor;

  // Tetos de entrada, os mesmos de api.py (lá barram valores que estouram as contas).
  const VALOR_MAX = 1e7;
  const PARCELAS_MAX = 18;
  const CANAL_MAX = 32;
  const PADRAO_CANAL = /^[a-z0-9_]+$/;

  // Na ordem dos campos do modelo da API: é a ordem dos erros em "detalhes".
  // Os limites de float são escritos como o Python os imprime ("0.0", "10000000.0").
  const LE_VALOR = [VALOR_MAX, VALOR_MAX.toFixed(1)];
  const CAMPOS = [
    { nome: "custo", tipo: "numero", gt: [0, "0.0"], le: LE_VALOR },
    { nome: "preco_venda", tipo: "numero", gt: [0, "0.0"], le: LE_VALOR },
    { nome: "frete", tipo: "numero", ge: [0, "0.0"], le: LE_VALOR, padrao: 0 },
    { nome: "margem_alvo", tipo: "numero", ge: [0, "0.0"], le: [motor.MARGEM_MAX, String(motor.MARGEM_MAX)],
      padrao: null, anulavel: true },
    { nome: "parcelas", tipo: "inteiro", ge: [1, "1"], le: [PARCELAS_MAX, String(PARCELAS_MAX)], padrao: 1 },
    { nome: "comissao", tipo: "logico", padrao: false },
    { nome: "custo_fixo_r", tipo: "numero", ge: [0, "0.0"], le: LE_VALOR, padrao: null, anulavel: true },
    { nome: "devolucao_pct", tipo: "numero", ge: [0, "0.0"],
      le: [motor.DEVOLUCAO_MAX, String(motor.DEVOLUCAO_MAX)], padrao: null, anulavel: true },
  ];
  const CAMPOS_CALCULAR = [...CAMPOS, { nome: "canal", tipo: "texto" }];

  // Exigidos um a um: os três últimos de "gerais"/"semaforo" podem vir de qualquer das duas partes.
  const EXIGIDOS = {
    gerais: ["custo_fixo_pct", "simples_pct", "comissao_pct", "encargos_comissao_pct", "margem_referencia",
      "devolucao_pct"],
    semaforo: ["margem_alvo_padrao", "piso_r", "criterio_verde"],
  };

  const responder = (status, corpo) =>
    new Response(JSON.stringify(corpo), { status, headers: { "Content-Type": "application/json" } });
  const erro422 = (msg, detalhes) => responder(422, { erro: msg, detalhes: detalhes || [] });

  // Primeira falha de um campo, na mesma ordem de checagem da API; null se o valor passa.
  // Tipos estritos: "10" e true não viram número.
  function falha(campo, v) {
    if (v === null && campo.anulavel) return null;
    if (campo.tipo === "logico") return typeof v === "boolean" ? null : "deve ser verdadeiro ou falso";
    if (campo.tipo === "texto") {
      if (typeof v !== "string") return "deve ser um texto";
      if (Array.from(v).length > CANAL_MAX) return `deve ter no máximo ${CANAL_MAX} caracteres`;
      return PADRAO_CANAL.test(v) ? null : "use só letras minúsculas, números e _";
    }
    if (campo.tipo === "inteiro") {
      if (!Number.isInteger(v)) return "deve ser um número inteiro";
    } else {
      if (typeof v !== "number") return "deve ser um número";
      if (!Number.isFinite(v)) return "deve ser um número finito";
    }
    if (campo.gt && !(v > campo.gt[0])) return `deve ser maior que ${campo.gt[1]}`;
    if (campo.ge && !(v >= campo.ge[0])) return `deve ser maior ou igual a ${campo.ge[1]}`;
    if (campo.le && !(v <= campo.le[0])) return `deve ser menor ou igual a ${campo.le[1]}`;
    return null;
  }

  // Devolve { valores } ou { detalhes } no formato do tratador de validação da API.
  function validar(texto, campos) {
    const um = (campo, msg) => ({ detalhes: [{ campo, mensagem: `${campo}: ${msg}` }] });
    let corpo = null;
    if (texto !== undefined && texto !== null && texto !== "") {
      try {
        corpo = JSON.parse(texto);
      } catch {
        return um("0", "JSON decode error");
      }
    }
    if (corpo === null) return um("", "campo obrigatório");
    if (typeof corpo !== "object" || Array.isArray(corpo)) {
      return um("", "Input should be a valid dictionary or object to extract fields from");
    }
    const valores = {}, detalhes = [];
    for (const campo of campos) {
      const presente = Object.prototype.hasOwnProperty.call(corpo, campo.nome);
      if (!presente && campo.padrao !== undefined) {
        valores[campo.nome] = campo.padrao;
        continue;
      }
      const msg = presente ? falha(campo, corpo[campo.nome]) : "campo obrigatório";
      if (msg) detalhes.push({ campo: campo.nome, mensagem: `${campo.nome}: ${msg}` });
      else valores[campo.nome] = corpo[campo.nome];
    }
    return detalhes.length ? { detalhes } : { valores };
  }

  // Nomes de entrada da API -> do motor.
  function entradaDoMotor(v) {
    const { margem_alvo, ...resto } = v;
    return { ...resto, margem: margem_alvo };
  }

  function calcular(dados, v) {
    return motor.avaliar(dados, entradaDoMotor(v));
  }

  function comparar(dados, v) {
    const e = entradaDoMotor(v);
    const { dres, ignorados } = motor.compararCanais(dados, e);
    const canais = dres.map((d) => motor.avaliar(dados, { ...e, canal: d.canal.canal }));
    return { canais, melhor_canal: canais.length ? canais[0].canal : null, ignorados };
  }

  // Parâmetros de consulta, com os mesmos limites e na mesma ordem de api.py.
  const CONSULTA_DESCOBERTA = [{ nome: "top", tipo: "inteiro", ge: 1, le: 1000, padrao: 50 }];
  const CONSULTA_NOTICIAS = [
    { nome: "limite", tipo: "inteiro", ge: 1, le: 200, padrao: 50 },
    { nome: "q", tipo: "texto", max: 100, padrao: null },
  ];
  // O que a API aceita como inteiro numa URL: "10", " 10 ", "+10", "10.0" e "1_000"; não "1e3" nem "1.".
  const INTEIRO = /^\s*[+-]?\d+(_\d+)*(\.0+)?\s*$/;

  function lerConsulta(url, campos) {
    const inicio = url.indexOf("?");
    const consulta = new URLSearchParams(inicio < 0 ? "" : url.slice(inicio + 1));
    const valores = {}, detalhes = [];
    for (const campo of campos) {
      // Parâmetro repetido: vale o último, como no servidor.
      const bruto = consulta.getAll(campo.nome).pop();
      let valor = campo.padrao, msg = null;
      if (bruto !== undefined && campo.tipo === "texto") {
        valor = bruto;
        if (Array.from(bruto).length > campo.max) msg = `deve ter no máximo ${campo.max} caracteres`;
      } else if (bruto !== undefined) {
        valor = INTEIRO.test(bruto) ? Number(bruto.replace(/_/g, "")) : NaN;
        if (Number.isNaN(valor)) msg = "deve ser um número inteiro";
        else if (valor < campo.ge) msg = `deve ser maior ou igual a ${campo.ge}`;
        else if (valor > campo.le) msg = `deve ser menor ou igual a ${campo.le}`;
      }
      const nome = `query.${campo.nome}`;
      if (msg) detalhes.push({ campo: nome, mensagem: `${nome}: ${msg}` });
      else valores[campo.nome] = valor;
    }
    return detalhes.length ? { detalhes } : { valores };
  }

  // O LIKE do SQLite, usado pela API, só ignora maiúsculas em ASCII; toLowerCase() iria além.
  const minusculas = (s) => s.replace(/[A-Z]+/g, (m) => m.toLowerCase());

  function filtrarDescoberta(dados, v) {
    return { ...dados, familias: dados.familias.slice(0, v.top) };
  }

  function filtrarNoticias(dados, v) {
    const texto = minusculas((v.q || "").trim());
    const achadas = texto ? dados.itens.filter((n) => minusculas(n.titulo).includes(texto)) : dados.itens;
    return { itens: achadas.slice(0, v.limite), total: achadas.length, avisos: dados.avisos };
  }

  const ROTAS = {
    "/descoberta": { metodo: "GET", consulta: CONSULTA_DESCOBERTA, arquivo: "descoberta", fazer: filtrarDescoberta },
    "/noticias": { metodo: "GET", consulta: CONSULTA_NOTICIAS, arquivo: "noticias", fazer: filtrarNoticias },
    "/calcular": { metodo: "POST", campos: CAMPOS_CALCULAR, fazer: calcular },
    "/comparar": { metodo: "POST", campos: CAMPOS, fazer: comparar },
    "/canais": { metodo: "GET", soCanais: true, fazer: (dados) => motor.listaCanais(dados.canais) },
    "/parametros": { metodo: "GET", fazer: (dados) => ({ ...dados, padroes: motor.padroes(dados) }) },
  };

  // Junta campo a campo; o que veio da empresa prevalece. Os canais são sempre os do app.
  function juntar(publicos, empresa) {
    const p = publicos || {}, e = empresa || {};
    return {
      ...p, ...e,
      gerais: { ...p.gerais, ...e.gerais },
      semaforo: { ...p.semaforo, ...e.semaforo },
      canais: p.canais,
    };
  }

  function faltantes(dados, soCanais) {
    const faltam = [];
    if (!soCanais) {
      for (const [secao, nomes] of Object.entries(EXIGIDOS)) {
        for (const nome of nomes) {
          const item = dados[secao][nome];
          if (!item || item.valor === undefined || item.valor === null) faltam.push(`${secao}.${nome}`);
        }
      }
    }
    if (!dados.canais || !Object.keys(dados.canais).length) faltam.push("canais");
    return faltam;
  }

  function criar() {
    // Cada fonte é um objeto ou uma função (que pode ser assíncrona), lida a cada pedido:
    // assim uma taxa alterada no aparelho vale na consulta seguinte.
    const fontes = { publicos: null, empresa: null, descoberta: null, noticias: null, meta: null };
    const ler = async (f) => (typeof f === "function" ? f() : f);

    // Data da coleta e créditos. Sempre o mesmo objeto, preenchido no lugar: a tela pode
    // guardar a referência.
    const meta = { coletado_em: null, creditos: [] };
    async function carregarMeta() {
      try {
        const m = await ler(fontes.meta);
        if (m) Object.assign(meta, { coletado_em: m.coletado_em || null, creditos: m.creditos || [] });
      } catch {
        // Sem a data e os créditos a consulta ainda vale; fica o que já havia.
      }
      return meta;
    }

    // Rotas que só leem um JSON publicado. O meta é carregado junto: quando a resposta chega,
    // a data e os créditos já estão disponíveis para mostrar ao lado dela.
    async function consultar(url, rota, cancelar) {
      const consulta = lerConsulta(url, rota.consulta);
      if (consulta.detalhes) return erro422("Entrada inválida.", consulta.detalhes);
      let dados = null;
      try {
        [dados] = await Promise.all([ler(fontes[rota.arquivo]), carregarMeta()]);
      } catch {
        // Cai na resposta abaixo.
      }
      cancelar();
      if (!dados) {
        return responder(500, { erro: "Dados do app indisponíveis; verifique a conexão e tente de novo.",
          detalhes: [] });
      }
      return responder(200, rota.fazer(dados, consulta.valores));
    }

    // Mesmo contrato do fetch para quem chama: opções { method, body, signal } e uma Response.
    async function pedir(url, opcoes) {
      const { method = "GET", body, signal } = opcoes || {};
      const cancelar = () => {
        if (signal && signal.aborted) throw new DOMException("Consulta cancelada.", "AbortError");
      };
      cancelar();
      const caminho = String(url).split("?")[0];
      if (!Object.prototype.hasOwnProperty.call(ROTAS, caminho)) return responder(404, { detail: "Not Found" });
      const rota = ROTAS[caminho];
      if (method.toUpperCase() !== rota.metodo) return responder(405, { detail: "Method Not Allowed" });
      if (rota.arquivo) return consultar(String(url), rota, cancelar);

      let valores;
      if (rota.campos) {
        const v = validar(body, rota.campos);
        if (v.detalhes) return erro422("Entrada inválida.", v.detalhes);
        valores = v.valores;
      }
      const dados = juntar(await ler(fontes.publicos), await ler(fontes.empresa));
      cancelar(); // a tela pode ter desistido enquanto as fontes carregavam
      const faltam = faltantes(dados, rota.soCanais);
      if (faltam.length) return erro422(`Faltam parâmetros para o cálculo: ${faltam.join(", ")}.`);
      try {
        return responder(200, rota.fazer(dados, valores));
      } catch (e) {
        // Parâmetro inválido também é 422: aqui quem digitou a taxa é o próprio usuário.
        if (e instanceof motor.ErroEntrada || e instanceof motor.ErroParametros) return erro422(e.message);
        throw e;
      }
    }

    return { pedir, meta, carregarMeta, configurar: (novas) => { Object.assign(fontes, novas); } };
  }

  // No app, as fontes são os arquivos publicados ao lado da página (caminho relativo: o site
  // fica numa subpasta).
  function criarNoNavegador() {
    const arquivo = (nome) => async () => {
      const r = await fetch(`dados/${nome}.json`);
      if (!r.ok) throw new Error(`dados/${nome}.json: HTTP ${r.status}`);
      return r.json();
    };
    // Os canais só mudam com um novo build: uma leitura por abertura, para cada tecla no
    // formulário não virar um pedido à rede. Falha não é guardada.
    const umaVez = (ler) => {
      let lido = null;
      return () => lido || (lido = ler().catch((e) => { lido = null; throw e; }));
    };
    const local = criar();
    local.configurar({ publicos: umaVez(arquivo("parametros")), descoberta: arquivo("descoberta"),
      noticias: arquivo("noticias"), meta: arquivo("meta") });
    local.pronto = local.carregarMeta();
    return local;
  }

  if (emNode) module.exports = { criar };
  else globalThis.RadarLocal = criarNoNavegador();
})();
