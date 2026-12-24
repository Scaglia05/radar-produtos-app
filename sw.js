// Deixa o app abrir sem rede. Só entra no build publicado.
"use strict";

// Todos os sites da conta dividem a mesma origem: o prefixo impede mexer no cache dos outros.
const PREFIXO = "radarapp-";
// A versão é o resumo do build: publicação nova, cache novo.
const CACHE = PREFIXO + "10aa53245f89f492";

const CASCA = ["./", "motor.js", "adaptador.js", "pwa.js", "manifest.webmanifest", "icone-192.png", "icone-512.png"];
// Só muda com um build novo e a calculadora depende dele para abrir: não espera a rede.
const PARAMETROS = "dados/parametros.json";
const DADOS = [PARAMETROS, "dados/descoberta.json", "dados/noticias.json", "dados/meta.json"];

self.addEventListener("install", (evento) => {
  // "reload" ignora o cache HTTP do navegador: senão a versão nova poderia guardar arquivo antigo.
  evento.waitUntil(caches.open(CACHE).then((c) =>
    c.addAll([...CASCA, ...DADOS].map((u) => new Request(u, { cache: "reload" })))));
});

self.addEventListener("activate", (evento) => {
  evento.waitUntil(caches.keys()
    .then((nomes) => Promise.all(nomes.filter((n) => n.startsWith(PREFIXO) && n !== CACHE).map((n) => caches.delete(n))))
    .then(() => self.clients.claim()));
});

// A troca de versão só acontece quando a pessoa pede, para não recarregar no meio de um cálculo.
self.addEventListener("message", (evento) => {
  if (evento.data === "ativar") self.skipWaiting();
});

// Rede "conectada" que não responde não gera erro: sem este limite a tela esperaria sem fim.
const LIMITE_MS = 4000;

async function daRede(pedido, cache) {
  const resposta = await fetch(pedido, { cache: "no-cache" });
  if (resposta.ok) {
    // Lê tudo antes de entregar: a conexão também pode parar no meio do arquivo.
    await resposta.clone().arrayBuffer();
    // Sem espaço para guardar não pode virar erro de leitura.
    await cache.put(pedido, resposta.clone()).catch(() => {});
  }
  return resposta;
}

// Dados mudam a cada coleta: rede primeiro, e a cópia guardada quando ela falha ou demora.
async function redePrimeiro(pedido) {
  const cache = await caches.open(CACHE);
  const rede = daRede(pedido, cache);
  const limite = new Promise((resolver) => setTimeout(resolver, LIMITE_MS));
  // Falha de rede vira "sem resposta" aqui; se não houver cópia, o erro reaparece no fim.
  const resposta = await Promise.race([rede.catch(() => null), limite]);
  if (resposta && resposta.ok) return resposta;
  // Quem perdeu a corrida continua: se chegar depois, atualiza a cópia para a próxima leitura.
  return (await cache.match(pedido, { ignoreVary: true })) || rede;
}

// A tela, os scripts e as taxas dos canais são de uma versão só: vêm do cache dela, sem misturar com a publicação seguinte.
async function cachePrimeiro(pedido, chave) {
  const cache = await caches.open(CACHE);
  return (await cache.match(chave, { ignoreSearch: true, ignoreVary: true })) || fetch(pedido);
}

self.addEventListener("fetch", (evento) => {
  const pedido = evento.request;
  const raiz = new URL("./", self.location.href).href;
  if (pedido.method !== "GET" || !pedido.url.startsWith(raiz)) return;
  const caminho = pedido.url.slice(raiz.length).split(/[?#]/)[0];
  if (DADOS.includes(caminho) && caminho !== PARAMETROS) evento.respondWith(redePrimeiro(pedido));
  else evento.respondWith(cachePrimeiro(pedido, caminho === "" || caminho === "index.html" ? raiz : pedido));
});
