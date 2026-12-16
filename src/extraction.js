const API_BASE = "https://generativelanguage.googleapis.com";

export const MAX_DOCUMENTS = 5;
const MAX_ATTEMPTS = 3;
const RETRY_DELAY_MS = 10_000;

export const AVAILABLE_MODELS = [
  "gemini-4-hydrogen",
  "gemini-3.8-flash",
  "gemini-3.5-flash-lite",
];
export const DEFAULT_MODEL = AVAILABLE_MODELS[0];

export const FILE_TYPES = [
  {
    extension: ".pdf",
    label: "PDF",
    mimeType: "application/pdf",
    hasValidHeader: (header) => header.includes("%PDF-"),
  },
  {
    extension: ".docx",
    label: "DOCX",
    mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    hasValidHeader: (header) => header.startsWith("PK\x03\x04"),
  },
];

export function findFileType(fileName) {
  const name = fileName.toLowerCase();
  return FILE_TYPES.find((type) => name.endsWith(type.extension)) ?? null;
}

export const PROMPT = `
Analise todos os documentos anexados (PDF ou DOCX) e utilize o conteúdo deles como fonte exclusiva de verdade. Caso haja mais de um documento, considere os papéis, relações e complementariedades entre eles conforme o próprio texto anexado.

Extraia as unidades administrativas que possuem atuação direta no ciclo de vida da estrutura organizacional descrita nos documentos. Inclua cargos individuais e coordenadorias quando forem relevantes e de alta hierarquia dentro da estrutura apresentada.

Regras de formatação e organização:
1. Retorne APENAS um objeto JSON válido (sem texto introdutório, explicações ou blocos de markdown fora do JSON), no formato {"SIGLA": "Nome da Unidade ou Cargo"}.
2. Ordene os itens por ordem decrescente de hierarquia (do nível mais alto para o mais baixo) de acordo com a estrutura organizacional descrita nos documentos.
3. Utilize a sigla predefinida quando existir nos documentos. Caso não exista, crie uma sigla em letras maiúsculas usando as iniciais do nome oficial, ignorando conectivos (como preposições, artigos e conjunções), evitando siglas duplicadas.
4. Não inclua vírgula após o último par chave-valor do objeto JSON.

Exemplo ilustrativo de formato de saída:
{
  "DG": "Diretoria-Geral",
  "SA": "Secretaria de Administração",
  "SOF": "Secretaria de Orçamento e Finanças",
  "CLC": "Coordenadoria de Licitações e Contratos"
}
`;

const SYSTEM_INSTRUCTION =
  "Você é um assistente especializado em análise normativa e organizacional. " +
  "Responda estritamente com base nos documentos fornecidos e retorne apenas " +
  "um objeto JSON válido, sem textos explicativos adicionais.";

export class ProcessingCancelled extends Error {
  constructor(message = "Processamento cancelado.") {
    super(message);
    this.name = "ProcessingCancelled";
  }
}

export class ApiError extends Error {
  constructor({ code, status, message, reason }) {
    super(`${code}${status ? ` ${status}` : ""}. ${message}`);
    this.name = "ApiError";
    this.code = code;
    this.status = status;
    this.reason = reason;
  }

  get isInvalidKey() {
    return this.reason.startsWith("API_KEY");
  }
}

export function toAscii(text) {
  return text.normalize("NFKD").replace(/[^\x00-\x7F]/g, "");
}

function wait(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new ProcessingCancelled());
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      reject(new ProcessingCancelled());
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function parseJson(text) {
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function createApiError(httpStatus, body, text) {
  const error = body?.error ?? {};
  const info = (error.details ?? []).find((detail) => detail?.reason);
  return new ApiError({
    code: error.code ?? httpStatus,
    status: error.status ?? "",
    message: error.message || text.slice(0, 300) || `HTTP ${httpStatus}`,
    reason: info?.reason ?? "",
  });
}

async function request(url, options) {
  let response;
  let text;
  try {
    response = await fetch(url, options);
    text = await response.text();
  } catch (error) {
    if (options.signal?.aborted) throw new ProcessingCancelled();
    throw new Error("Não foi possível conectar ao Gemini.", { cause: error });
  }
  const body = parseJson(text);
  if (!response.ok) throw createApiError(response.status, body, text);
  return { headers: response.headers, body };
}

async function uploadFile(apiKey, document, mimeType, signal) {
  const { headers } = await request(`${API_BASE}/upload/v1beta/files`, {
    method: "POST",
    headers: {
      "x-goog-api-key": apiKey,
      "Content-Type": "application/json",
      "X-Goog-Upload-Protocol": "resumable",
      "X-Goog-Upload-Command": "start",
      "X-Goog-Upload-Header-Content-Length": String(document.data.length),
      "X-Goog-Upload-Header-Content-Type": mimeType,
    },
    body: JSON.stringify({ file: { displayName: toAscii(document.name) } }),
    signal,
  });

  const uploadUrl = headers.get("x-goog-upload-url");
  if (!uploadUrl) {
    throw new Error("O Gemini não informou o endereço para envio do arquivo.");
  }

  const { body } = await request(uploadUrl, {
    method: "POST",
    headers: {
      "x-goog-api-key": apiKey,
      "X-Goog-Upload-Command": "upload, finalize",
      "X-Goog-Upload-Offset": "0",
    },
    body: document.data,
    signal,
  });

  const uploaded = body?.file;
  if (!uploaded?.name || !uploaded.uri) {
    throw new Error("O Gemini não confirmou o recebimento do arquivo.");
  }
  return uploaded;
}

async function deleteFile(apiKey, fileName) {
  await request(`${API_BASE}/v1beta/${fileName}`, {
    method: "DELETE",
    headers: { "x-goog-api-key": apiKey },
  });
}

async function generateContent(apiKey, model, parts, signal) {
  const { body } = await request(`${API_BASE}/v1beta/models/${model}:generateContent`, {
    method: "POST",
    headers: { "x-goog-api-key": apiKey, "Content-Type": "application/json" },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: SYSTEM_INSTRUCTION }] },
      contents: [{ role: "user", parts }],
      generationConfig: { responseMimeType: "application/json" },
    }),
    signal,
  });
  return body;
}

function responseText(body) {
  const parts = body?.candidates?.[0]?.content?.parts ?? [];
  return parts
    .filter((part) => typeof part.text === "string" && !part.thought)
    .map((part) => part.text)
    .join("");
}

export async function extractDocuments(
  documents,
  { apiKey, model = DEFAULT_MODEL, onProgress, signal } = {},
) {
  if (!AVAILABLE_MODELS.includes(model)) {
    throw new Error("Modelo inválido.");
  }
  if (!documents?.length) {
    throw new Error("Selecione ao menos um arquivo PDF ou DOCX.");
  }
  if (documents.length > MAX_DOCUMENTS) {
    throw new Error(`Envie no máximo ${MAX_DOCUMENTS} arquivos.`);
  }
  for (const document of documents) {
    if (!findFileType(document.name)) {
      throw new Error(`'${document.name}' não é um arquivo .pdf ou .docx.`);
    }
  }

  const checkCancelled = () => {
    if (signal?.aborted) throw new ProcessingCancelled();
  };

  checkCancelled();
  if (!apiKey) {
    throw new Error("A chave de API do Gemini não está configurada no servidor.");
  }
  const uploadedFiles = [];

  try {
    const parts = [];
    for (const document of documents) {
      checkCancelled();
      const { mimeType } = findFileType(document.name);
      const uploaded = await uploadFile(apiKey, document, mimeType, signal);
      uploadedFiles.push(uploaded);
      checkCancelled();
      parts.push(
        { text: `Documento anexado: ${document.name}` },
        { fileData: { mimeType: uploaded.mimeType || mimeType, fileUri: uploaded.uri } },
      );
    }
    parts.push({ text: PROMPT });

    let response = null;
    let lastError = null;
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      checkCancelled();
      onProgress?.({ model, attempt, maxAttempts: MAX_ATTEMPTS });
      try {
        response = await generateContent(apiKey, model, parts, signal);
        checkCancelled();
        break;
      } catch (error) {
        checkCancelled();
        if (!(error instanceof ApiError) || (error.code !== 429 && error.code !== 503)) {
          throw error;
        }
        lastError = error;
        if (attempt < MAX_ATTEMPTS) {
          await wait(RETRY_DELAY_MS, signal);
        }
      }
    }

    if (response === null) {
      const reason = [lastError.code, lastError.status].filter(Boolean).join(" ");
      throw new Error(
        `O modelo ${model} está temporariamente indisponível (${reason}). ` +
          "Tente novamente mais tarde ou escolha outro modelo.",
      );
    }

    const text = responseText(response);
    if (!text) {
      throw new Error("O modelo não retornou conteúdo. Tente novamente.");
    }

    let result;
    try {
      result = JSON.parse(text);
    } catch {
      throw new Error("A API retornou uma resposta que não é JSON válido.");
    }
    if (result === null || typeof result !== "object" || Array.isArray(result)) {
      throw new Error("A API não retornou um objeto JSON.");
    }

    return JSON.stringify(result, null, 2);
  } finally {
    const deletions = await Promise.allSettled(
      uploadedFiles.map((uploaded) => deleteFile(apiKey, uploaded.name)),
    );
    for (const deletion of deletions) {
      if (deletion.status === "rejected") {
        console.warn("Não foi possível remover um arquivo enviado ao Gemini:", deletion.reason);
      }
    }
  }
}
