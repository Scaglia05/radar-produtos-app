// Instalação e atualização do app. Só entra no build publicado.
(function () {
  "use strict";
  if (!("serviceWorker" in navigator)) return;

  // Recarrega só depois de a pessoa pedir; a primeira instalação também troca o controlador.
  let pedida = false;
  navigator.serviceWorker.addEventListener("controllerchange", () => { if (pedida) location.reload(); });

  function avisar(registro, novo) {
    const caixa = document.getElementById("atualizacao");
    const botao = document.getElementById("b-atualizar");
    if (!caixa || !botao) return;
    botao.onclick = () => {
      pedida = true;
      botao.disabled = true;
      (registro.waiting || novo).postMessage("ativar");
    };
    caixa.hidden = false;
  }

  // Só há "versão nova" se já existe uma no comando; na primeira visita não há o que avisar.
  function acompanhar(registro, novo) {
    if (!novo) return;
    const ver = () => { if (novo.state === "installed" && navigator.serviceWorker.controller) avisar(registro, novo); };
    novo.addEventListener("statechange", ver);
    ver();
  }

  addEventListener("load", async () => {
    try {
      const registro = await navigator.serviceWorker.register("sw.js", { scope: "./" });
      registro.addEventListener("updatefound", () => acompanhar(registro, registro.installing));
      acompanhar(registro, registro.waiting || registro.installing);
      // O app instalado pode ficar dias aberto: procura versão nova quando volta ao primeiro plano.
      document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "visible") registro.update().catch(() => {});
      });
    } catch {
      // Sem service worker o app funciona; só não abre sem rede.
    }
  });
})();
