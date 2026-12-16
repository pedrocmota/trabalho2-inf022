# Extração de unidades administrativas

Aplicação web para enviar documentos PDF ou DOCX ao Gemini e baixar a extração
em um arquivo JSON. É feita só com HTML, CSS e JavaScript de navegador, sem
servidor: a página conversa direto com a API do Gemini.

## Executar

1. Abra `src/index.html` no navegador (duplo clique funciona) ou sirva a pasta
   `src/` com qualquer servidor estático.
2. Na primeira vez, a página pede a chave de API do Gemini. Ela fica salva no
   `localStorage` do navegador. Use **Trocar chave** ou **Remover chave** para
   alterá-la. Se o Gemini recusar a chave, a página pede outra.
3. Escolha de 1 a 5 documentos **PDF ou DOCX** (é possível misturar os dois),
   com limite total de 50 MB por envio, e clique em **Extrair informações**.

Os DOCX são enviados ao Gemini como estão, e as imagens embutidas, como
fluxogramas, também entram na análise. Após o processamento, a tela exibe uma
prévia e oferece o resultado para download como `resultado.json`.

**Cancelar processamento** interrompe a extração na hora, inclusive a
requisição em curso ao Gemini. Os arquivos enviados à API são removidos ao fim
de cada extração, mesmo após um cancelamento ou erro. Se a aba for fechada no
meio do processamento, a página não consegue removê-los, e a API do Gemini os
apaga sozinha após 48 horas.

## Arquivos

| Arquivo | Papel |
| --- | --- |
| `src/extraction.js` | Conversa com o Gemini: upload dos documentos, troca de modelo, novas tentativas e limpeza |
| `src/app.js` | Interface, validação dos documentos e chave de API |
| `src/index.html`, `src/styles.css` | Página (tema escuro) |

## Chave de API

A chave fica em texto puro no `localStorage` e pode ser lida por quem tiver
acesso a esse navegador. Use uma chave própria e restrita a esta finalidade.
