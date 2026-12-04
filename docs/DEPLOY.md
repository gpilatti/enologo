# Publicar o Enólogo (MVP)

São três peças: a chave Anthropic (com teto de gasto), o Worker na Cloudflare (proxy, quotas, telemetria) e as páginas no GitHub Pages. Tempo total estimado: 30 a 45 minutos.

## 1. Anthropic: workspace dedicado com teto de gasto

1. Em [console.anthropic.com](https://console.anthropic.com), em **Settings > Workspaces**, cria um workspace `Enologo`.
2. Nesse workspace, define um **spend limit** mensal. A consola trabalha em USD: 50 EUR são cerca de 57 USD.
3. Cria uma API key **dentro desse workspace** e guarda-a. É ela que vai para o Worker.

O limite da Anthropic é a rede de segurança. O aviso aos 45 EUR e o ecrã de contacto vêm do Worker (`MONTHLY_BUDGET_EUR`).

## 2. Cloudflare Worker e base D1

Precisas de Node 20 ou superior e de uma conta Cloudflare (o plano grátis chega).

```bash
cd worker
npm install
npx wrangler login
```

Criar a base de dados e copiar o `database_id` que aparece para `worker/wrangler.toml`:

```bash
npx wrangler d1 create enologo
```

Criar as tabelas:

```bash
npm run db:init
```

Guardar os segredos. São pedidos de forma interativa e nunca ficam no repositório:

```bash
npx wrangler secret put ANTHROPIC_API_KEY
```

```bash
npx wrangler secret put IP_SALT
```

(para o `IP_SALT`, escreve uma frase aleatória qualquer)

Opcional, para o dashboard do piloto (`dashboard.html`): um token de administração com pelo menos 24 caracteres, gerado num gestor de passwords. Sem ele, `/admin/stats` responde `admin_disabled`.

```bash
npx wrangler secret put ADMIN_TOKEN
```

Opcional, para dispositivos sem quota (o teu telemóvel): os IDs completos separados por vírgula. O código de 8 caracteres nas Definições é o início do ID; o ID completo encontra-se no D1 com `SELECT DISTINCT device FROM events WHERE device LIKE 'xxxxxxxx%'`. Estes dispositivos ficam sem quota mensal nem limite por IP, mas continuam sujeitos ao teto de orçamento. O ID mora no localStorage: limpar os dados do site, ou instalar o app no iOS (armazenamento separado do Safari), gera outro.

```bash
npx wrangler secret put UNLIMITED_DEVICES
```

Publicar:

```bash
npm run deploy
```

O comando devolve um URL do tipo `https://enologo-api.<teu-subdominio>.workers.dev`. Testa-o:

```bash
curl https://enologo-api.<teu-subdominio>.workers.dev/health
```

Tem de responder `{"ok":true}`.

## 3. Ligar o app ao Worker

Em `js/config.js`, troca `API_BASE` pelo URL do passo anterior. Se mudares o código de grupo, atualiza também `GROUP_CODE` e a variável `ACCESS_CODES` em `worker/wrangler.toml`.

Opcional: preenche `CONTACT_EMAIL` para aparecer no ecrã de limite.

Sempre que alterares ficheiros do app, sobe também `CACHE_VERSION` em `sw.js` e `APP_VERSION` em `js/config.js`. É isso que faz os telemóveis dos testers receberem a versão nova.

## 4. GitHub Pages

O Pages já está ativo no repositório e serve o branch `main`. Basta fazer merge do branch de trabalho para `main`. Ao fim de 1 ou 2 minutos o app fica em `https://gpilatti.github.io/enologo/`.

## 5. Testes antes de partilhar

No iPhone (Safari):
- [ ] Abrir o link: aparece o ecrã com os 3 passos de instalação.
- [ ] Instalar pelo botão Partilhar. Abrir pelo ícone: não aparece o ecrã de instalação.
- [ ] Analisar uma garrafa real. Confirmar que aparecem as pesquisas e o nome do vinho antes da ficha completa.
- [ ] Ativar o modo de voo e abrir o app: a adega aparece com o aviso de sem rede.

No Android (Chrome):
- [ ] Abrir o link: aparece o botão "Instalar app" (ou a instrução pelo menu ⋮).
- [ ] Repetir a análise e o teste offline.

Dentro do WhatsApp:
- [ ] Tocar no link a partir de uma conversa e confirmar que a instrução faz sentido.

No final, confirma no D1 que os eventos chegaram:

```bash
cd worker && npm run db:report
```

## 6. Mensagem para o grupo

> Olá a todos! Estou a testar um app que fiz para decidir quando abrir cada garrafa da adega. Tiram uma foto ao rótulo e ele devolve a janela de consumo, um veredicto e sugestões de serviço, com base no produtor, na colheita e na forma como a garrafa está guardada.
>
> https://gpilatti.github.io/enologo/
>
> Abram o link no Safari (iPhone) ou no Chrome (Android) e sigam as instruções para o instalar no ecrã principal. Cada pessoa tem 10 análises por mês. No fim de cada ficha há um 👍/👎: usem-no, é o que me diz se as fichas estão certas.

## Dashboard do piloto

Abre `https://gpilatti.github.io/enologo/dashboard.html` e introduz o `ADMIN_TOKEN`. Fica guardado só nesse browser ("Sair" apaga-o). Mostra o funil do utilizador, a instalação, o custo face ao teto, as análises por dia, as decisões do revisor, os erros, os vinhos analisados e o feedback. Para trocar o token, grava um novo secret: o antigo deixa de funcionar de imediato.

## Operação

| Situação | O que fazer |
|---|---|
| O link foi partilhado fora do grupo | Muda `ACCESS_CODES` no `wrangler.toml` (ex.: `VINHO27`), `npm run deploy`, e partilha `https://gpilatti.github.io/enologo/?c=VINHO27`. Atualiza também `GROUP_CODE` em `config.js`. |
| Mudar de modelo | Altera `MODEL` no `wrangler.toml` e corre `npm run deploy`. O app não precisa de ser atualizado. Confirma que o modelo novo tem preço em `PRICES` no `src/index.js`. |
| Dar mais análises a alguém | Sobe `DEVICE_MONTHLY_QUOTA` para todos, ou apaga as linhas desse dispositivo na tabela `analyses` do mês. |
| Erros "Exceeded CPU" nos logs | O plano grátis tem 10 ms de CPU por pedido. Passa para o Workers Paid (5 USD por mês). |
| Ver logs em direto | `cd worker && npx wrangler tail` |
