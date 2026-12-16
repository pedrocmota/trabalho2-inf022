(function () {
  "use strict";

  const { MAX_DOCUMENTS, findFileType, ProcessingCancelled, ApiError, extractDocuments } =
    globalThis.Extraction;

  const MAX_TOTAL_SIZE = 50 * 1024 * 1024;
  const STORAGE_KEY = "GEMINI_API_KEY";

  const form = document.querySelector("#documents-form");
  const fileInput = document.querySelector("#documents");
  const fileSummary = document.querySelector("#file-summary");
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

  const keyStatusText = document.querySelector("#key-status-text");
  const changeKeyButton = document.querySelector("#change-key");
  const removeKeyButton = document.querySelector("#remove-key");
  const keyDialog = document.querySelector("#key-dialog");
  const keyForm = document.querySelector("#key-form");
  const keyInput = document.querySelector("#key-input");
  const keyError = document.querySelector("#key-error");
  const keyCancelButton = document.querySelector("#key-cancel");

  let downloadUrl = null;
  let abortController = null;

  document.querySelector("#max-documents").textContent = String(MAX_DOCUMENTS);

  function readApiKey() {
    try {
      return localStorage.getItem(STORAGE_KEY) || "";
    } catch {
      return "";
    }
  }

  function updateKeyStatus() {
    const apiKey = readApiKey();
    keyStatusText.textContent = apiKey
      ? `Chave de API salva neste navegador (termina em …${apiKey.slice(-4)}).`
      : "Nenhuma chave de API salva.";
    removeKeyButton.hidden = !apiKey;
  }

  function showKeyError(message) {
    keyError.textContent = message;
    keyError.hidden = !message;
  }

  function openKeyDialog(errorMessage = "") {
    keyInput.value = "";
    showKeyError(errorMessage);
    keyCancelButton.hidden = !readApiKey();
    if (!keyDialog.open) keyDialog.showModal();
    keyInput.focus();
  }

  keyForm.addEventListener("submit", (event) => {
    event.preventDefault();
    const apiKey = keyInput.value.trim();
    if (!apiKey) {
      showKeyError("Informe a chave de API.");
      return;
    }
    try {
      localStorage.setItem(STORAGE_KEY, apiKey);
    } catch {
      showKeyError(
        "Não foi possível salvar a chave neste navegador. Verifique se o armazenamento local está permitido.",
      );
      return;
    }
    keyInput.value = "";
    updateKeyStatus();
    keyDialog.close();
  });

  keyCancelButton.addEventListener("click", () => keyDialog.close());

  keyDialog.addEventListener("cancel", (event) => {
    if (!readApiKey()) event.preventDefault();
  });
  keyDialog.addEventListener("close", () => {
    if (!readApiKey()) openKeyDialog();
  });

  changeKeyButton.addEventListener("click", () => openKeyDialog());

  removeKeyButton.addEventListener("click", () => {
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch {}
    updateKeyStatus();
    openKeyDialog();
  });

  window.addEventListener("storage", (event) => {
    if (event.key !== STORAGE_KEY && event.key !== null) return;
    updateKeyStatus();
    if (!readApiKey()) openKeyDialog();
  });

  async function getDocuments() {
    const files = Array.from(fileInput.files);
    if (!files.length) {
      throw new Error("Selecione ao menos um arquivo PDF ou DOCX.");
    }
    if (files.length > MAX_DOCUMENTS) {
      throw new Error(`Envie no máximo ${MAX_DOCUMENTS} arquivos.`);
    }

    const totalSize = files.reduce((sum, file) => sum + file.size, 0);
    if (totalSize > MAX_TOTAL_SIZE) {
      const megabytes = (totalSize / (1024 * 1024)).toFixed(1).replace(".", ",");
      throw new Error(`Os arquivos selecionados somam ${megabytes} MB. Limite total: 50 MB.`);
    }

    for (const file of files) {
      const fileType = findFileType(file.name);
      if (!fileType) {
        throw new Error(`'${file.name}' não é um arquivo .pdf ou .docx.`);
      }
      const bytes = await file.slice(0, 1024).arrayBuffer();
      const header = new TextDecoder("latin1").decode(bytes);
      if (!fileType.hasValidHeader(header)) {
        throw new Error(`'${file.name}' não parece ser um ${fileType.label} válido.`);
      }
    }

    return files;
  }

  function showProgress({ model, attempt, attemptsPerModel, attemptsRemaining }) {
    progressMessage.textContent = `Modelo: ${model}`;
    progressDetails.textContent =
      `Tentativa ${attempt} de ${attemptsPerModel} neste modelo. ` +
      `Restam ${attemptsRemaining} tentativa${attemptsRemaining === 1 ? "" : "s"}.`;
  }

  function showResult(result) {
    resultText.textContent = result;
    if (downloadUrl) URL.revokeObjectURL(downloadUrl);
    downloadUrl = URL.createObjectURL(
      new Blob([result], { type: "application/json;charset=utf-8" }),
    );
    downloadResult.href = downloadUrl;
    downloadResult.download = "resultado.json";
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
    submitButton.textContent = processing ? "Processando..." : "Extrair informações";
    cancelButton.hidden = !processing;
    cancelButton.disabled = false;
    cancelButton.textContent = "Cancelar processamento";
    changeKeyButton.disabled = processing;
    removeKeyButton.disabled = processing;
  }

  cancelButton.addEventListener("click", () => {
    if (!abortController) return;
    cancelButton.disabled = true;
    cancelButton.textContent = "Cancelando...";
    progressMessage.textContent = "Cancelando processamento...";
    progressDetails.textContent = "";
    abortController.abort();
  });

  fileInput.addEventListener("change", () => {
    const count = fileInput.files.length;
    fileSummary.textContent = count
      ? `${count} arquivo${count === 1 ? "" : "s"} selecionado${count === 1 ? "" : "s"}.`
      : "Nenhum arquivo escolhido";
  });

  form.addEventListener("submit", async (event) => {
    event.preventDefault();

    const apiKey = readApiKey();
    if (!apiKey) {
      openKeyDialog();
      return;
    }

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
      const documents = await getDocuments();
      const result = await extractDocuments(documents, {
        apiKey,
        onProgress: showProgress,
        signal: abortController.signal,
      });
      showResult(result);
    } catch (error) {
      if (error instanceof ProcessingCancelled) {
        showStatus("Processamento cancelado.");
      } else if (error instanceof ApiError) {
        showError(`Falha ao consultar o Gemini: ${error.message}`);
        if (error.isInvalidKey) {
          openKeyDialog("O Gemini recusou a chave salva. Informe uma chave válida.");
        }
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

  updateKeyStatus();
  if (!readApiKey()) openKeyDialog();
})();
