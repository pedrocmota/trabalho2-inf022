(function () {
  "use strict";

  const MAX_DOCUMENTS = 5;
  const MAX_TOTAL_SIZE = 50 * 1024 * 1024;
  const sizeFormat = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 1 });

  const form = document.querySelector("#documents-form");
  const auditObjectInput = document.querySelector("#audit-object");
  const fileInput = document.querySelector("#documents");
  const fileSummary = document.querySelector("#file-summary");
  const modelSelect = document.querySelector("#model");
  const progress = document.querySelector("#progress");
  const progressMessage = document.querySelector("#progress-message");
  const progressDetails = document.querySelector("#progress-details");
  const requestError = document.querySelector("#request-error");
  const requestStatus = document.querySelector("#request-status");
  const resultPanel = document.querySelector("#result-panel");
  const resultText = document.querySelector("#result-text");
  const downloadResult = document.querySelector("#download-result");
  const submitButton = form.querySelector('button[type="submit"]');
  const cancelButton = document.querySelector("#cancel-button");

  let downloadUrl = null;
  let abortController = null;
  let modelsLoaded = false;

  async function loadModels() {
    try {
      const response = await fetch("/api/models");
      if (!response.ok) throw new Error();
      const { models, defaultModel } = await response.json();
      modelSelect.replaceChildren(
        ...models.map((model) => new Option(model, model, model === defaultModel, model === defaultModel)),
      );
      modelsLoaded = true;
      modelSelect.disabled = Boolean(abortController);
    } catch {
      modelSelect.replaceChildren(new Option("Modelos indisponíveis", ""));
      showError("Não foi possível carregar a lista de modelos. Recarregue a página.");
    }
  }

  function formatSize(bytes) {
    if (bytes >= 1024 * 1024) {
      return `${sizeFormat.format(bytes / (1024 * 1024))} MB`;
    }
    if (bytes >= 1024) {
      return `${sizeFormat.format(bytes / 1024)} KB`;
    }
    return `${bytes} bytes`;
  }

  function renderFileSummary() {
    const files = Array.from(fileInput.files);
    if (!files.length) {
      fileSummary.textContent = "Nenhum arquivo escolhido";
      return;
    }
    const list = document.createElement("ul");
    list.className = "file-list";
    for (const file of files) {
      const name = document.createElement("span");
      name.className = "file-name";
      name.textContent = file.name;
      const size = document.createElement("span");
      size.textContent = `(${formatSize(file.size)})`;
      const item = document.createElement("li");
      item.append(name, " ", size);
      list.append(item);
    }
    fileSummary.replaceChildren(list);
  }

  function checkSelection(auditObject) {
    if (!auditObject) {
      throw new Error("Informe o objeto da auditoria.");
    }
    const files = Array.from(fileInput.files);
    if (!files.length) {
      throw new Error("Selecione ao menos um arquivo PDF ou DOCX.");
    }
    if (files.length > MAX_DOCUMENTS) {
      throw new Error(`Envie no máximo ${MAX_DOCUMENTS} arquivos.`);
    }
    const totalSize = files.reduce((sum, file) => sum + file.size, 0);
    if (totalSize > MAX_TOTAL_SIZE) {
      throw new Error(
        `Os arquivos selecionados somam ${formatSize(totalSize)}. Limite total: 50 MB.`,
      );
    }
  }

  async function readError(response) {
    try {
      const body = await response.json();
      if (body?.error) return body.error;
    } catch {}
    return "Não foi possível iniciar o processamento.";
  }

  function showProgress({ model, attempt, maxAttempts }) {
    progressMessage.textContent = `Modelo: ${model}`;
    progressDetails.textContent = `Tentativa ${attempt} de ${maxAttempts}.`;
  }

  function resultFileName(auditObject) {
    const slug = auditObject
      .normalize("NFKD")
      .replace(/[^\w\s-]/g, "")
      .trim()
      .replace(/[\s_-]+/g, "-")
      .toLowerCase()
      .slice(0, 60)
      .replace(/-+$/, "");
    return slug ? `participantes-${slug}.json` : "participantes.json";
  }

  function showResult(result, auditObject) {
    resultText.textContent = result;
    if (downloadUrl) URL.revokeObjectURL(downloadUrl);
    downloadUrl = URL.createObjectURL(
      new Blob([result], { type: "application/json;charset=utf-8" }),
    );
    downloadResult.href = downloadUrl;
    downloadResult.download = resultFileName(auditObject);
    downloadResult.hidden = false;
    resultPanel.hidden = false;
  }

  function showError(message) {
    requestError.textContent = message;
    requestError.hidden = false;
  }

  function showStatus(message) {
    requestStatus.textContent = message;
    requestStatus.hidden = false;
  }

  function setProcessing(processing) {
    progress.hidden = !processing;
    progress.setAttribute("aria-busy", String(processing));
    submitButton.disabled = processing;
    submitButton.textContent = processing ? "Processando..." : "Identificar participantes";
    modelSelect.disabled = processing || !modelsLoaded;
    cancelButton.hidden = !processing;
    cancelButton.disabled = false;
    cancelButton.textContent = "Cancelar processamento";
  }

  async function readEvents(response, onEvent) {
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let pending = "";
    while (true) {
      const { value, done } = await reader.read();
      pending += decoder.decode(value ?? new Uint8Array(), { stream: !done });
      const lines = pending.split("\n");
      pending = lines.pop();
      for (const line of lines) {
        if (line.trim()) onEvent(JSON.parse(line));
      }
      if (done) break;
    }
    if (pending.trim()) onEvent(JSON.parse(pending));
  }

  cancelButton.addEventListener("click", () => {
    if (!abortController) return;
    cancelButton.disabled = true;
    cancelButton.textContent = "Cancelando...";
    progressMessage.textContent = "Cancelando processamento...";
    progressDetails.textContent = "";
    abortController.abort();
  });

  fileInput.addEventListener("change", renderFileSummary);

  form.addEventListener("submit", async (event) => {
    event.preventDefault();

    const auditObject = auditObjectInput.value.replace(/\s+/g, " ").trim();
    const formData = new FormData(form);
    formData.set("auditObject", auditObject);
    const count = fileInput.files.length;
    progressMessage.textContent = count
      ? `Enviando ${count} arquivo${count === 1 ? "" : "s"} para análise...`
      : "Enviando arquivos para análise...";
    progressDetails.textContent = "";
    requestError.hidden = true;
    requestStatus.hidden = true;
    resultPanel.hidden = true;
    downloadResult.hidden = true;
    setProcessing(true);
    abortController = new AbortController();

    try {
      checkSelection(auditObject);

      let response;
      try {
        response = await fetch("/api/extract", {
          method: "POST",
          body: formData,
          headers: { Accept: "application/x-ndjson" },
          signal: abortController.signal,
        });
      } catch (error) {
        if (error.name === "AbortError") throw error;
        throw new Error("Não foi possível conectar ao servidor.");
      }
      if (!response.ok) {
        throw new Error(await readError(response));
      }

      let finished = false;
      await readEvents(response, (data) => {
        if (data.type === "progress") {
          showProgress(data);
        } else if (data.type === "complete") {
          showResult(data.result, auditObject);
          finished = true;
        } else if (data.type === "error") {
          throw new Error(data.message);
        } else if (data.type === "cancelled") {
          showStatus("Processamento cancelado.");
          finished = true;
        }
      });
      if (!finished) {
        throw new Error("A conexão foi encerrada antes da conclusão.");
      }
    } catch (error) {
      if (error.name === "AbortError") {
        showStatus("Processamento cancelado.");
      } else {
        showError(error.message);
      }
    } finally {
      setProcessing(false);
      abortController = null;
    }
  });

  window.addEventListener("beforeunload", () => {
    if (downloadUrl) URL.revokeObjectURL(downloadUrl);
  });

  loadModels();
})();
