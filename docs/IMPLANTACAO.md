# Implantação

O objetivo aqui é ter a plataforma no ar sem custo nenhum, e sem cartão de
crédito em serviço algum. São três peças gratuitas:

| Peça | Onde | Por quê |
|---|---|---|
| Banco | [Neon](https://neon.tech) | PostgreSQL com camada gratuita que não expira |
| Back-end | [Render](https://render.com) | Docker, camada gratuita sem cartão |
| Front-end | [Vercel](https://vercel.com) | Site estático, camada gratuita generosa |

O back-end sobe como servidor único: os quatro serviços num processo, com o
transporte de eventos dentro do processo. O porquê está na
[decisão 2](adr/0002-transporte-de-eventos.md).

## 1. Banco no Neon

1. Entre em neon.tech e crie a conta (dá para entrar com a conta do GitHub).
2. Crie um projeto. Região: `AWS us-west-2 (Oregon)`, a mesma das máquinas
   gratuitas do Render. Banco e serviço na mesma região economiza uma ida e
   volta pela internet em toda consulta, o que pesa num plano que hiberna.
3. No painel, em **Connection Details**, copie a string de conexão. Ela vem
   assim:

   ```
   postgresql://usuario:senha@ep-algo-123456-pooler.c-2.us-west-2.aws.neon.tech/neondb?sslmode=require
   ```

   **Tire o `-pooler` do endereço.** O Neon oferece dois: o com `-pooler` passa
   por PgBouncer em modo transação, e o Flyway usa `pg_advisory_lock`, que é de
   sessão e não sobrevive a isso. Com um pool de cinco conexões e uma instância
   só, a conexão direta é a certa.

4. Guarde as três partes separadas, que é como o serviço espera:

   ```
   BANCO_URL      jdbc:postgresql://ep-algo-123456.c-2.us-west-2.aws.neon.tech/neondb?sslmode=require
   BANCO_USUARIO  usuario
   BANCO_SENHA    senha
   ```

   Repare no `jdbc:` no começo e no `sslmode=require` no fim. Sem o `sslmode`,
   o Neon recusa a conexão; sem o `jdbc:`, o driver não entende o endereço.

Não é preciso criar tabela nenhuma. O Flyway cria tudo na primeira subida.

## Sobre a hibernação, e o que fazer com ela

A camada gratuita do Render desliga o serviço depois de **quinze minutos sem
receber requisição**. A visita seguinte espera ele subir, e isso leva de trinta
a noventa segundos: medimos 91 numa chamada real.

Duas coisas tratam isso, e as duas já estão no repositório.

**A tela avisa.** Passados quatro segundos de espera, o carregando explica que
o servidor está acordando e que não precisa recarregar. Antes disso não fala
nada, porque na maioria das visitas a resposta chega antes e explicar
hibernação para quem esperou meio segundo só cria dúvida.

**Um monitor externo mantém acordado.** É o que funciona, e a escolha veio de
uma medição, não de preferência. Use o [cron-job.org](https://cron-job.org) ou
o [UptimeRobot](https://uptimerobot.com), os dois gratuitos: aponte para
`https://vitrine-bauru-api.onrender.com/api/vivo` a cada cinco minutos, método
GET, **só de segunda a sexta, das 8h às 20h de Brasília** (o cron-job.org
deixa escolher dias e horas). Não use `/actuator/health`: ele consulta o banco
a cada chamada.

**Por que a janela, e não 24 horas (medido em 03/12/2026).** Enquanto a API
está acordada, o publicador do outbox consulta o banco a cada 500 ms, e o
Postgres do Neon só dorme depois de cinco minutos sem consulta. Então o banco
fica acordado exatamente o mesmo tempo que a API. A máquina do Neon é de 0,25
CU e o plano gratuito dá 100 CU-hora por projeto no mês: 24 horas por dia
consomem cerca de 186 e esgotam a cota na metade do mês. Foi o que aconteceu
em outubro. A demonstração passou para um Postgres gratuito do Render, que
expira em 30 dias, e caiu em 28/11. Na janela de dias úteis são cerca de 280
horas e 70 CU-hora, com folga para visitas fora dela.

**Por que não bastou o GitHub Actions.** O
`.github/workflows/manter-api-acordada.yml` pede execução a cada dez minutos.
Em 01/09/2026 conferimos o que o GitHub entregou de fato: **quatro execuções em
dezenove horas, espaçadas de cinco em cinco horas.** Agendamento na camada
gratuita é ordem de chegada, não compromisso, e fluxo de alta frequência é o
primeiro a ser descartado quando a fila aperta. Pior: dormindo há horas, o
serviço passou a demorar mais que os 120 segundos do `curl`, e as três últimas
execuções registraram `000` sem resposta.

O fluxo continua no repositório, agora com limite de 240 segundos e como **rede
de segurança**: se o monitor externo cair, ele ainda acorda o serviço de vez em
quando. O que não dá é depender só dele.

**A conta de horas, que vale para qualquer um dos dois:** o ping consome as
mesmas horas de instância que ele protege. A cota gratuita é de 750 horas por
mês, e a janela de dias úteis usa cerca de 280. Isso também deixa espaço para
um segundo serviço web gratuito na mesma conta do Render, o que não cabia com
a API acordada 24 horas.

## Por que a API não vai para a Vercel

A pergunta é natural, porque o front-end já está lá e a Vercel passou a aceitar
`Dockerfile.vercel` com Spring Boot desde junho de 2026. Só que, para este
caso, mudar piora. Três motivos, do mais grave para o menos:

**O container da Vercel escala para zero depois de cinco minutos sem tráfego**,
contra os quinze do Render. O problema que se quer resolver ficaria três vezes
mais frequente.

**Os processos de fundo parariam.** A Vercel serve requisição HTTP e cobra CPU
ativa; entre requisições o container não tem execução garantida. Este projeto
depende de trabalho que roda sozinho: o publicador do outbox a cada 500 ms, a
varredura de exclusão da LGPD a cada dez minutos, o prazo da saga, o expurgo do
inbox de madrugada. Isso é a arquitetura do sistema, não um detalhe. A própria
documentação da Vercel recomenda Render para carga que "não cabe no modelo
requisição-resposta ou precisa de instância sempre ligada".

**A imagem provavelmente não cabe.** O limite é de 250 MB descompactados. O
JRE Alpine dá cerca de 180 MB e o jar do servidor único tem 88 MB, o que passa
de 260 MB. A exceção de 5 GB existe, mas só para Node.js, Bun e Python.

Se um dia a exigência for uptime sem depender de ping, os caminhos reais são o
plano pago do Render, uns sete dólares por mês, ou uma máquina Always Free da
Oracle Cloud, que não hiberna e roda a JVM inteira sem adaptação.

Se o projeto passar a ter uso de verdade, o plano pago do Render resolve por
uns sete dólares por mês e dispensa tudo isso.

## 2. Back-end no Render

O repositório tem um `render.yaml`, então o Render monta o serviço sozinho:

1. Entre em render.com e conecte a conta do GitHub.
2. **New > Blueprint**, escolha o repositório `vitrine-bauru` e confirme.

   **Use Blueprint mesmo, e não New > Web Service.** Criando o serviço pela
   API ou escolhendo o tipo à mão, o `render.yaml` não é lido, e o que se
   perde não aparece na tela: o serviço sobe e funciona. Foi o que houve aqui,
   e o campo que ficou vazio foi o **Health Check Path**. Sem ele o Render
   manda tráfego para a instância nova antes de a aplicação estar de pé, e a
   partida leva 253 segundos com Flyway e semeador rodando no meio, então quem
   abrisse durante um deploy pegava erro. Sem ele o Render também não percebe
   aplicação travada com o processo vivo, que é o caso do pool de conexão
   esgotado. Se o serviço já existe, confira em **Settings > Health Checks**
   que o caminho é `/actuator/health`.

3. O Render lê o `render.yaml`, cria o serviço e pede os valores que faltam.
   Preencha:

   | Variável | Valor |
   |---|---|
   | `BANCO_URL` | o que você guardou no passo 1 |
   | `BANCO_USUARIO` | idem |
   | `BANCO_SENHA` | idem |
   | `ORIGENS_PERMITIDAS` | deixe `http://localhost:5173` por enquanto |

   O `VITRINE_SEGREDO_JWT` é gerado pelo próprio Render, e é assim que deve
   ser: segredo não entra no repositório.

4. A primeira construção leva de cinco a dez minutos, porque compila o projeto
   inteiro dentro do contêiner.
5. Quando terminar, confira:

   ```bash
   curl https://vitrine-bauru-api.onrender.com/actuator/health
   curl https://vitrine-bauru-api.onrender.com/api/busca/resumo
   ```

   O segundo já deve trazer dez lojas e trinta produtos: com `DEMO_ATIVO=true`,
   a demonstração é semeada na primeira subida.

**A camada gratuita hiberna depois de 15 minutos sem acesso**, e a primeira
requisição depois disso espera a máquina acordar e a JVM subir. Como tratar
isso está em "Sobre a hibernação", acima. Antes de uma apresentação, abra a
página cinco minutos antes de qualquer jeito.

## 3. Front-end na Vercel

```bash
cd web
npx vercel --prod
```

Ou pelo painel: **Add New > Project**, escolha o repositório, e configure:

| Campo | Valor |
|---|---|
| Root Directory | `web` |
| Framework Preset | Vite |
| Build Command | `npm run build` |
| Output Directory | `dist` |

E as variáveis de ambiente:

| Variável | Valor |
|---|---|
| `VITE_API_URL` | `https://vitrine-bauru-api.onrender.com` |
| `VITE_DADOS_DE_EXEMPLO` | `true`, só na demonstração |

Com `VITE_DADOS_DE_EXEMPLO=true`, a vitrine pública mostra as lojas fictícias da
demonstração quando o servidor não responde em cinco segundos, com um aviso no
topo da página. **Não ligue isso num ambiente com lojas de verdade**: o
visitante veria loja inventada no lugar da real.

Depois do primeiro deploy, volte ao Render e troque `ORIGENS_PERMITIDAS` para o
endereço que a Vercel deu (algo como `https://vitrine-bauru.vercel.app`). Sem
isso, o navegador recusa as chamadas por CORS, e a tela fica vazia sem
explicação.

## 4. Conferindo que ficou de pé

Abra o endereço da Vercel e verifique, nesta ordem:

- a vitrine abre com produtos, sem pedir login;
- a busca por "bolo" encontra alguma coisa;
- a tela de entrar mostra os dois botões de demonstração;
- entrar como empreendedora abre o painel com a situação da loja;
- entrar como SEDECON mostra a fila de moderação com cadastros esperando.

Se a vitrine abrir vazia, quase sempre é uma destas três: `ORIGENS_PERMITIDAS`
sem o endereço certo, `VITE_API_URL` errado, ou o serviço ainda acordando.

## E-mail de verdade (opcional)

Sem configuração, os e-mails são escritos no log em vez de enviados, o que é o
certo para a demonstração, cheia de endereço fictício.

Para enviar de verdade, crie uma conta no [Resend](https://resend.com) (3 mil
e-mails por mês na camada gratuita), verifique um domínio e configure no
Render:

```
EMAIL_ATIVO      true
RESEND_CHAVE     re_...
EMAIL_REMETENTE  Vitrine Bauru <nao-responda@seudominio.com.br>
```

## Reiniciar a demonstração

A demonstração é pública, e qualquer pessoa aprova cadastro e publica produto
nela. Sem reiniciar, em uma semana a vitrine vira um amontoado de teste alheio.

O fluxo `.github/workflows/reiniciar-demonstracao.yml` faz isso de madrugada.
Ele precisa destes segredos no repositório:

```
DEMO_BANCO_HOST      ep-algo-123456.us-west-2.aws.neon.tech   (sem o "-pooler")
DEMO_BANCO_NOME      neondb
DEMO_BANCO_USUARIO   usuario
DEMO_BANCO_SENHA     senha
DEMO_URL             https://vitrine-bauru-api.onrender.com
RENDER_DEPLOY_HOOK   https://api.render.com/deploy/srv-...?key=...
```

**O `RENDER_DEPLOY_HOOK` não é opcional**, e o fluxo se recusa a apagar o banco
sem ele. O motivo é uma armadilha que custou uma demonstração fora do ar em
01/09/2026: o semeador é um `ApplicationRunner`, roda na subida da aplicação e
só com as tabelas vazias. A versão antiga do fluxo apagava o banco e contava
com a **hibernação** para o processo subir de novo. Quando o monitor externo
passou a manter a API acordada o tempo todo, o processo deixou de reiniciar
sozinho: o banco era apagado, a aplicação continuava de pé sobre um esquema que
não existia mais, e toda chamada virava 500 até alguém reiniciar à mão.

O endereço está em **Render > vitrine-bauru-api > Settings > Deploy Hook**. É
um gatilho estreito de propósito: só dispara deploy desse serviço, ao contrário
de uma chave de API, que abriria a conta inteira.

**O banco precisa aceitar conexão externa.** O fluxo roda num executor do
GitHub, que não tem IP fixo, e entra pelo endereço externo do banco. No Render,
banco criado pelo painel já vem com `0.0.0.0/0` na lista de acesso; criado pela
API sem a lista, vem vazio, e lista vazia desliga o acesso externo. Foi o que
aconteceu com o banco recriado em 30/10/2026: o reinício falhou todo dia com
`SSL connection has been closed unexpectedly` até 02/11, quando a lista voltou
para `0.0.0.0/0`. A aplicação não sentiu nada, porque fala com o banco pela rede
interna. O dado é fictício e a conexão exige TLS e a senha gerada pelo Render.

## Voltando para quatro processos

Nada do que está aqui impede a topologia de verdade. Com um broker e quatro
bancos disponíveis, é trocar variável de ambiente:

```
TRANSPORTE_DE_EVENTOS=kafka
KAFKA_SERVIDORES=seu-broker:9092
```

e subir os quatro serviços com o `docker-compose.yml` ou com os manifestos em
[`k8s/`](../k8s/). O código é o mesmo.

### Kustomize por ambiente

A base do Kustomize fica em [`k8s/base/`](../k8s/base/). O que muda entre
ambientes fica nos overlays, sem copiar o manifesto todo:

```
kubectl kustomize k8s/overlays/producao      # produção
kubectl kustomize k8s/overlays/homologacao   # dados de demonstração e uma réplica da borda
```

Produção fixa a versão da imagem no próprio overlay, que é onde o deploy troca a
versão no ar. Homologação liga o `DEMO_ATIVO`, aponta a origem permitida para o
endereço de teste e reduz a borda a uma réplica. O CI de segurança renderiza os
dois e varre a configuração com o Trivy; a integridade referencial continua no
[`conferir-manifestos.py`](../k8s/conferir-manifestos.py).

### Políticas com Kyverno

[`k8s/politicas/`](../k8s/politicas/) é um chart Helm com a política Kyverno
(`ValidatingPolicy` em CEL, o formato atual; a `ClusterPolicy` antiga está
depreciada no Kyverno 1.19) que impõe a postura dos pods no namespace da
Vitrine: não-root, sem escalar privilégio, raiz somente leitura, imagem com tag
fixa ou digest e teto de memória. O chart começa em `Audit` e vira `Enforce`
quando o cluster está limpo.

O CI prova as duas direções: o `kyverno test` roda os casos de
[`k8s/politicas/testes/`](../k8s/politicas/testes/), em que cada pod ruim quebra
uma regra e tem de ser recusado; e o `kyverno apply` contra o manifesto de
produção tem de passar, com pelo menos uma avaliação registrada, para o verde
não sair de uma política que não casou recurso nenhum.

### GitOps com Flux

[`gitops/clusters/producao/`](../gitops/clusters/producao/) descreve o estado do
cluster para o Flux reconciliar: a `GitRepository` observa a branch de produção,
a `Kustomization` aplica o overlay de produção com `prune`, e a `HelmRelease`
instala o chart de políticas em `Enforce`. É declarativo; o Flux e o Kyverno
ficam no cluster, instalados pelo operador da plataforma.
