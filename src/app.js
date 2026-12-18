import express from "express";
import multer from "multer";
import { fileURLToPath } from "node:url";
import {
  AVAILABLE_MODELS,
  DEFAULT_MODEL,
  MAX_AUDIT_OBJECT_LENGTH,
  MAX_DOCUMENTS,
  ApiError,
  ProcessingCancelled,
  extractDocuments,
  findFileType,
  normalizeAuditObject,
} from "./extraction.js";

const MAX_TOTAL_SIZE = 50 * 1024 * 1024;
const MAX_REQUEST_SIZE = MAX_TOTAL_SIZE + 1024 * 1024;
const PUBLIC_DIR = fileURLToPath(new URL("./public", import.meta.url));
const TOTAL_SIZE_MESSAGE = "Os arquivos enviados excedem o limite total de 50 MB.";
const MAX_FILES_MESSAGE = `Envie no máximo ${MAX_DOCUMENTS} arquivos.`;

class RequestError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const UPLOAD_ERRORS = {
  LIMIT_FILE_SIZE: [413, TOTAL_SIZE_MESSAGE],
  LIMIT_FILE_COUNT: [400, MAX_FILES_MESSAGE],
  LIMIT_UNEXPECTED_FILE: [400, MAX_FILES_MESSAGE],
};

const upload = multer({
  storage: multer.memoryStorage(),
  defParamCharset: "utf8",
  limits: { fileSize: MAX_TOTAL_SIZE, files: MAX_DOCUMENTS + 1 },
}).array("documents", MAX_DOCUMENTS);

function receiveFiles(req, res) {
  return new Promise((resolve, reject) => {
    upload(req, res, (error) => {
      if (!error) {
        resolve(req.files ?? []);
        return;
      }
      const [status, message] = UPLOAD_ERRORS[error.code] ?? [
        400,
        "Não foi possível ler os arquivos enviados.",
      ];
      reject(new RequestError(status, message));
    });
  });
}

function getAuditObject(body) {
  const auditObject = normalizeAuditObject(body?.auditObject);
  if (!auditObject) {
    throw new RequestError(400, "Informe o objeto da auditoria.");
  }
  if (auditObject.length > MAX_AUDIT_OBJECT_LENGTH) {
    throw new RequestError(
      400,
      `O objeto da auditoria deve ter no máximo ${MAX_AUDIT_OBJECT_LENGTH} caracteres.`,
    );
  }
  return auditObject;
}

function getModel(body) {
  const model = body?.model || DEFAULT_MODEL;
  if (!AVAILABLE_MODELS.includes(model)) {
    throw new RequestError(400, "Modelo inválido.");
  }
  return model;
}

function getDocuments(files) {
  if (!files.length) {
    throw new RequestError(400, "Selecione ao menos um arquivo PDF ou DOCX.");
  }
  const totalSize = files.reduce((sum, file) => sum + file.size, 0);
  if (totalSize > MAX_TOTAL_SIZE) {
    throw new RequestError(413, TOTAL_SIZE_MESSAGE);
  }

  return files.map((file) => {
    const name = file.originalname.split(/[\\/]/).pop().trim();
    const fileType = findFileType(name);
    if (!fileType) {
      throw new RequestError(400, `'${name}' não é um arquivo .pdf ou .docx.`);
    }
    const header = file.buffer.subarray(0, 1024).toString("latin1");
    if (!fileType.hasValidHeader(header)) {
      throw new RequestError(400, `'${name}' não parece ser um ${fileType.label} válido.`);
    }
    return { name, data: file.buffer };
  });
}

function toErrorEvent(error) {
  if (error instanceof ProcessingCancelled) {
    return { type: "cancelled" };
  }
  console.error("Falha na extração:", error.message);
  if (error instanceof ApiError) {
    return {
      type: "error",
      message: error.isInvalidKey
        ? "O Gemini recusou a chave de API configurada no servidor."
        : `Falha ao consultar o Gemini: ${error.message}`,
    };
  }
  return { type: "error", message: error.message };
}

export function createApp({ apiKey }) {
  const app = express();
  app.disable("x-powered-by");
  app.use(express.static(PUBLIC_DIR));

  app.get("/api/models", (_req, res) => {
    res.json({ models: AVAILABLE_MODELS, defaultModel: DEFAULT_MODEL });
  });

  app.post("/api/extract", async (req, res) => {
    if (Number(req.headers["content-length"]) > MAX_REQUEST_SIZE) {
      req.once("end", () => res.status(413).json({ error: TOTAL_SIZE_MESSAGE }));
      req.resume();
      return;
    }

    let auditObject;
    let documents;
    let model;
    try {
      const files = await receiveFiles(req, res);
      auditObject = getAuditObject(req.body);
      model = getModel(req.body);
      documents = getDocuments(files);
    } catch (error) {
      res.status(error.status ?? 400).json({ error: error.message });
      return;
    }

    if (!apiKey) {
      res.status(503).json({
        error: "A chave de API do Gemini não está configurada no servidor.",
      });
      return;
    }

    const controller = new AbortController();
    res.on("close", () => {
      if (!res.writableFinished) controller.abort();
    });

    res.status(200).set({
      "Content-Type": "application/x-ndjson; charset=utf-8",
      "Cache-Control": "no-cache",
      "X-Accel-Buffering": "no",
    });
    res.flushHeaders();

    const send = (event) => {
      if (!res.writableEnded && !res.destroyed) {
        res.write(`${JSON.stringify(event)}\n`);
      }
    };

    try {
      const result = await extractDocuments(documents, {
        apiKey,
        auditObject,
        model,
        signal: controller.signal,
        onProgress: (progress) => send({ type: "progress", ...progress }),
      });
      send({ type: "complete", result });
    } catch (error) {
      send(toErrorEvent(error));
    }
    res.end();
  });

  app.use((error, _req, res, next) => {
    console.error(error);
    if (res.headersSent) {
      next(error);
      return;
    }
    res.status(500).json({ error: "Erro interno do servidor." });
  });

  return app;
}
