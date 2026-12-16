# Extração de unidades administrativas

Aplicação web para enviar documentos PDF ou DOCX ao Gemini e baixar a extração
em um arquivo JSON. O navegador envia os documentos a um servidor Express, que
consulta o Gemini. A chave de API fica só no servidor e nunca chega ao
navegador.

## Executar

1. Instale as dependências (Node.js 20.12 ou superior):

   ```powershell
   yarn install
   ```

2. Copie `.env.example` para `.env` e preencha a chave:

   ```text
   GEMINI_API_KEY=sua_chave
   ```

   Também é possível definir `GEMINI_API_KEY` direto no ambiente. Nesse caso,
   o valor do ambiente tem prioridade sobre o `.env`.

3. Inicie o servidor:

   ```powershell
   yarn start
   ```

4. Abra `http://127.0.0.1:3000`.

A porta e o endereço podem ser trocados com as variáveis `PORT` e `HOST`.

## Uso

A tela aceita de 1 a 5 documentos **PDF ou DOCX** (é possível misturar os
dois), com limite total de 50 MB por envio. Os DOCX são enviados ao Gemini como
estão, e as imagens embutidas, como fluxogramas, também entram na análise.

Antes de extrair, escolha o modelo do Gemini: `gemini-4-hydrogen` (padrão),
`gemini-3.8-flash` ou `gemini-3.5-flash-lite`. A extração usa só o modelo
escolhido. Não há troca automática para outro modelo. Se o modelo estiver
sobrecarregado (erros 429 ou 503), o servidor tenta de novo no mesmo modelo
até 3 vezes, com 10 segundos de intervalo. Se continuar indisponível, a tela
mostra o erro e sugere tentar mais tarde ou escolher outro modelo.

Durante o processamento, a tela mostra o modelo e a tentativa em andamento. Ao
final, exibe uma prévia e oferece o resultado para download como
`resultado.json`.

**Cancelar processamento** interrompe a extração na hora, inclusive a
requisição em curso ao Gemini. O mesmo vale se a aba for fechada. Os arquivos
enviados à API do Gemini são removidos ao fim de cada extração, mesmo após um
cancelamento ou erro. A exceção é o servidor ser encerrado à força no meio de
uma extração: nesse caso, a API do Gemini apaga os arquivos sozinha após 48
horas.

## Arquivos

| Arquivo | Papel |
| --- | --- |
| `src/server.js` | Ponto de entrada: lê o `.env` e inicia o servidor |
| `src/app.js` | Rotas Express: arquivos estáticos, `GET /api/models` e `POST /api/extract`, que valida os documentos e o modelo e transmite o progresso em NDJSON |
| `src/extraction.js` | Conversa com o Gemini: lista de modelos, upload dos documentos, novas tentativas e limpeza |
| `src/public/` | Página (`index.html`, `main.js`, `styles.css`, tema escuro) |

## API

`GET /api/models` retorna os modelos aceitos e o padrão:
`{"models": [...], "defaultModel": "gemini-4-hydrogen"}`.

`POST /api/extract` recebe `multipart/form-data` com os arquivos no campo
`documents` e, opcionalmente, o modelo no campo `model`. Sem `model`, usa o
padrão. Um modelo fora da lista retorna `400`. Erros de validação retornam
`400` ou `413` com `{"error": "..."}`. Se a chave não estiver configurada,
retorna `503`. Em caso de sucesso, a resposta é `application/x-ndjson`, com um
evento JSON por linha:

| `type` | Conteúdo |
| --- | --- |
| `progress` | `model`, `attempt`, `maxAttempts` |
| `complete` | `result`: o objeto JSON extraído, formatado como texto |
| `error` | `message` |
| `cancelled` | — |
