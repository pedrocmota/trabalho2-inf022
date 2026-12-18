# Participantes da auditoria

Aplicação web que identifica, a partir de documentos normativos, os
participantes do processo ligado a um objeto de auditoria e os artigos que
fundamentam essa participação. O usuário informa o objeto da auditoria (por
exemplo, "Gestão de segurança da informação") e envia os documentos,
normalmente o Regulamento Geral do órgão e, se houver, normas específicas do
tema. O Gemini seleciona só as unidades com atribuições diretas nesse processo,
e o resultado pode ser baixado em JSON.

O navegador envia os dados a um servidor Express, que consulta o Gemini. A
chave de API fica só no servidor e nunca chega ao navegador.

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

Informe o **objeto da auditoria** (obrigatório, até 500 caracteres). O campo
sugere alguns temas, mas aceita qualquer texto. Depois, envie de 1 a 5
documentos **PDF ou DOCX** (é possível misturar os dois), com limite total de
50 MB por envio. Os DOCX são enviados ao Gemini como estão, e as imagens
embutidas, como fluxogramas, também entram na análise.

O Regulamento Geral do TRT5 (RA TRT5 nº 011/2015, consolidado em 21/12/2024)
está em `docs/`. Os documentos "Entendimento do objeto" da mesma pasta já
apontam unidades e artigos de cada tema. Por isso, servem para conferir o
resultado, mas não devem ser enviados junto num teste do mesmo tema.

Antes de extrair, escolha o modelo do Gemini: `gemini-4-hydrogen` (padrão),
`gemini-3.8-flash` ou `gemini-3.5-flash-lite`. A extração usa só o modelo
escolhido. Não há troca automática para outro modelo. Se o modelo estiver
sobrecarregado (erros 429 ou 503), o servidor tenta de novo no mesmo modelo
até 3 vezes, com 10 segundos de intervalo. Se continuar indisponível, a tela
mostra o erro e sugere tentar mais tarde ou escolher outro modelo.

Durante o processamento, a tela mostra o modelo e a tentativa em andamento. Ao
final, exibe uma prévia e oferece o resultado para download, com o nome
baseado no objeto (por exemplo, `participantes-gestao-de-pessoas.json`). O
resultado tem este formato:

```json
{
  "objeto": "Gestão de segurança da informação",
  "participantes": [
    {
      "sigla": "COSI",
      "nome": "Coordenadoria de Segurança da Informação",
      "artigos": ["Art. 71-Ac, I a IV"],
      "justificativa": "Desenvolve e gere o Sistema de Gestão de Segurança da Informação do Tribunal."
    },
    {
      "sigla": "DESC",
      "nome": "Divisão Especializada em Segurança Cibernética",
      "artigos": ["Art. 71-Af, I e II"],
      "justificativa": "Implementa e monitora as ações de segurança cibernética dos ativos de informação."
    }
  ],
  "artigos_do_processo": ["Art. 71-Ab"]
}
```

- `objeto`: o texto informado, exatamente como foi enviado ao modelo.
- `participantes`: unidades, colegiados e cargos com atribuição direta no
  processo, do nível hierárquico mais alto para o mais baixo. Cada um traz os
  artigos com suas atribuições no tema e uma justificativa curta.
- `artigos_do_processo`: artigos sobre o processo ou o tema como um todo, que
  não se referem a um participante específico.

O exemplo acima é um trecho: os artigos existem no Regulamento Geral, mas uma
resposta real traria mais participantes.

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
| `src/app.js` | Rotas Express: arquivos estáticos, `GET /api/models` e `POST /api/extract`, que valida o objeto, os documentos e o modelo e transmite o progresso em NDJSON |
| `src/extraction.js` | Conversa com o Gemini: prompt, lista de modelos, upload dos documentos, novas tentativas, validação da resposta e limpeza |
| `src/public/` | Página (`index.html`, `main.js`, `styles.css`, tema escuro) |

## API

`GET /api/models` retorna os modelos aceitos e o padrão:
`{"models": [...], "defaultModel": "gemini-4-hydrogen"}`.

`POST /api/extract` recebe `multipart/form-data` com o objeto da auditoria no
campo `auditObject` (obrigatório), os arquivos no campo `documents` e,
opcionalmente, o modelo no campo `model`. Sem `model`, usa o padrão. Um objeto
vazio ou com mais de 500 caracteres, ou um modelo fora da lista, retorna `400`. Erros de validação retornam
`400` ou `413` com `{"error": "..."}`. Se a chave não estiver configurada,
retorna `503`. Em caso de sucesso, a resposta é `application/x-ndjson`, com um
evento JSON por linha:

| `type` | Conteúdo |
| --- | --- |
| `progress` | `model`, `attempt`, `maxAttempts` |
| `complete` | `result`: o JSON com `objeto`, `participantes` e `artigos_do_processo`, formatado como texto |
| `error` | `message` |
| `cancelled` | — |
