# Desenho do Projeto B

Data: 2026-12-03. Defesa B: 2026-12-07.
Estado: proposta para aprovacao do usuario. Depois de aprovado, vira
REQ-11 em diante na [especificacao](../../specification.md) e DEC-53 em
diante na [arquitetura](../../architecture.md), e o plano de execucao vai
para o [plano](../../plan.md) e para issues no GitHub Project.

## Fontes e precedencia

1. Enunciado v0.7 (15/10/26), Projeto B, itens 1 a 4. E a fonte normativa;
   substitui o v0.6 em `docs/references/`.
2. Respostas do professor no Discord (19/11 a 03/12/2026), registradas abaixo
   como "Professor".
3. Capitulo "Escalonamento de Tempo Real", secao 2.8: apoio para entender os
   servidores e justificar decisoes, nunca fonte de requisito.

Tudo que nao vem de 1 ou 2 esta marcado como **decisao da equipe** ou
**pendente com o professor**.

## Exemplo do professor

[caso-teste-rt-b-exemplo.txt](../../references/caso-teste-rt-b-exemplo.txt)
(RM, quantum 2, 1 CPU) precisa carregar sem erro (A.3.3.7) e vira teste de
aceitacao da carga. O que ele confirma:

- IDs de servidor com caixa misturada (`sS1`, `Ps02`): o prefixo e
  reconhecido sem distinguir caixa.
- ID numerico para esporadica (`15`) e prefixo livre (`esp02`): o tipo vem do
  periodo, nao do ID.
- Campos com zeros a esquerda (`00`, `02`) e `;` final com lista vazia.
- Aperiodicas com prazo (3, 5, 2): a fila dos servidores usa EDF entre elas.
- Esporadicas validas: `15` (min 10; 0,11,21,47) e `esp02` (min 3;
  7,10,13,30,37,41).
- **Teste de escalonabilidade**: periodicas + SS1 + PS02 somam
  U = 0,2 + 0,067 + 0,2 + 0,2 = 0,667, abaixo do teto RM com n = 4 (0,757).
  Se as esporadicas entrassem com `C/min` (0,2 e 0,333), U = 1,2 e o
  proprio exemplo do professor teria as duas esporadicas recusadas. Isso
  apoia a proposta de que esporadica atendida por servidor ja esta coberta
  pela utilizacao do servidor.

## Objetivo

Estender o simulador da Parte A para executar tarefas aperiodicas e
esporadicas sem interferir nas periodicas, por meio dos servidores BS, PS,
DS e SS, com teste de escalonabilidade antes de aceitar tarefas e com o
Gantt mostrando separadamente a execucao do servidor e a da tarefa servida.
Todos os requisitos gerais e da Parte A continuam valendo (RM, EDF, varias
CPUs, passo a passo com retrocesso, edicao, arquivo, SVG, pacote).

### Fora do escopo

- Mutex, E/S e comunicacao entre tarefas (citados nos objetivos e no A.3.1,
  mas nao nos requisitos da Parte B). Confirmar com o professor.
- Servidor de troca de prioridade (PE): nao esta na lista do B.2.
- Servidores especificos para EDF do Anexo A: o professor mandou tratar o
  servidor como tarefa periodica comum.
- Testes exatos (tempo de resposta); so o teste por utilizacao.

### O que seria fracasso mesmo funcionando

- Um arquivo valido do formato B que nao carrega (A.3.3.7: falha grave).
- Uma aperiodica executando alem da capacidade do servidor.
- Uma periodica perdendo prazo por causa de aperiodica servida.
- Quebrar o passo a passo com retrocesso ou o limite de 20 arquivos.

## Mudancas no que a Parte A decidiu

| Item da Parte A                                      | Passa a ser                                                               |
| ---------------------------------------------------- | ------------------------------------------------------------------------- |
| DEC-29: periodo 0 recebe periodo padrao 15 com aviso | Revogada: periodo 0 e aperiodica, guardado como 0 no TCB (B.1.2)          |
| REQ-06: periodo negativo e erro                      | Periodo negativo e tarefa esporadica (B.1.3)                              |
| REQ-07 e DEC-26: sem teste de escalonabilidade       | Teste obrigatorio antes de aceitar tarefas (B.3)                          |
| DEC-48: ID e texto livre sem significado             | IDs `BSn`, `PSn`, `DSn`, `SSn` declaram servidores (B.2)                  |
| A.3.3.5: `lista_eventos` guardada sem executar       | Lida nas esporadicas (instantes de chegada); nas demais continua guardada |
| DEC-09: aperiodica gera um job                       | Mantida; esporadica gera um job por instante listado                      |

## Modelo de tarefas

O tipo de cada linha e derivado na carga e guardado na definicao da tarefa
(`kind`), para o nucleo nunca reinterpretar o ID ou o periodo depois.

| Tipo       | Como e reconhecido                                            | Jobs                                                                      |
| ---------- | ------------------------------------------------------------- | ------------------------------------------------------------------------- |
| Servidor   | ID casa `^(BS\|PS\|DS\|SS)[0-9]+$` sem distinguir caixa (B.2) | Nenhum job proprio; ver "Servidores"                                      |
| Periodica  | periodo > 0 e ID nao e de servidor                            | Ate 10 (A.4.4)                                                            |
| Aperiodica | periodo = 0                                                   | 1, no ingresso (B.1.2, DEC-09)                                            |
| Esporadica | periodo < 0                                                   | 1 por instante de `lista_eventos`, ate 100 (B.1.3; Professor: limite 100) |

- **Decisao da equipe**: `PS`, `PSa` ou `PS1x` nao sao servidores; sao tarefas
  comuns e seguem as regras do periodo. O prefixo exige pelo menos um digito.
- Prazo de aperiodica ou esporadica igual a 0 significa "sem prazo"
  (Professor, citando 2.8.2): o job nao recebe marca de prazo perdido e conta
  como prazo infinito nas comparacoes. Prazo > 0 e relativo a cada chegada.
  A validacao de DEC-10 passa a aceitar prazo 0 so para esses dois tipos.
  Quem implementar deve conferir que o prazo infinito sobrevive a copia dos
  snapshots (copia via JSON perderia `Infinity`).

### Esporadicas (B.1.3)

- `lista_eventos` = `instante01,instante02,...`, inteiros >= 0 relativos ao
  ingresso. A chegada absoluta do job k e `ingresso + instante_k`.
- Validacao na carga, com linha, campo, valor e motivo (como DEC-19):
  lista vazia, valor nao inteiro ou negativo, mais de 100 instantes, ordem nao
  crescente, e dois instantes consecutivos com diferenca menor que
  `|periodo|`.
- **Pendente com o professor**: violar o intervalo minimo e erro ou aviso.
  Proposta: erro, porque o enunciado manda "verificar a propriedade" e uma
  esporadica fora dela nao e esporadica.

### Aperiodicas e esporadicas sem nenhum servidor

Professor: se o arquivo nao tem servidor, elas concorrem diretamente com as
periodicas, sem BS automatico. No RM continuam com a menor prioridade
(DEC-17); no EDF usam o proprio prazo absoluto (infinito se o prazo for 0).
**Pendente com o professor**: confirmar a prioridade no RM e no EDF sem prazo.

## Servidores

### Regra geral (Professor)

- O servidor e uma tarefa periodica: `ingresso` = inicio, `duracao` =
  capacidade, `periodo` = periodo, `prazo` = prazo relativo de cada periodo.
  Sua prioridade sai do algoritmo do sistema como a de qualquer periodica:
  RM pelo periodo; EDF pelo prazo absoluto do periodo corrente.
- A capacidade e **global por servidor**: varias aperiodicas suas podem
  executar ao mesmo tempo em CPUs diferentes, cada uma gastando 1 unidade
  por tick. Vale para os quatro tipos. Cada servidor gerencia a sua.
- Uma requisicao que comecou a ser atendida fica presa ao servidor ate
  terminar, mesmo se ele perder a CPU ou a capacidade.
- Escolha dentro da fila: FIFO por chegada; requisicoes com prazo sao
  ordenadas por prazo absoluto (EDF) a frente das sem prazo. Empate restante
  segue A.4.3.
- Todos os servidores veem a mesma fila; quem pega uma requisicao a tira da
  fila (B.2.2).

### Como isso entra no motor (decisao da equipe)

O servidor nao vira job. Quem ocupa CPU continua sendo o job da aperiodica,
o que preserva o invariante "um job, no maximo uma CPU por tick". Em cada
dispatch, antes da politica:

1. Cada servidor com capacidade oferece a politica no maximo
   `capacidade restante` requisicoes: primeiro as ja presas a ele, depois as
   livres da fila, na ordem da fila. Servidores escolhem requisicoes livres
   na ordem de prioridade entre eles.
2. A requisicao oferecida vira candidata com a **prioridade do servidor**.
   `PolicyCandidate` ganha um campo opcional com a definicao e o prazo
   absoluto do servidor; RM e EDF leem a prioridade dali quando presente.
   Nenhuma politica conhece BS/PS/DS/SS (A.4.2 continua valendo).
3. Depois de executar o tick, cada servidor perde 1 unidade de capacidade por
   requisicao sua que executou. A requisicao executada fica presa a ele.

Entre candidatas de mesma prioridade, o desempate A.4.3 usa os valores do
proprio job da requisicao (prazo, chegada, duracao), como na Parte A. O
quantum vale para a requisicao como para qualquer job.

Com isso a capacidade nunca e ultrapassada: com 1 unidade sobrando e 2
requisicoes pedindo, so a primeira da fila e oferecida (Professor aceitou
1 tick = 1 unidade com solucao propria; esta e a solucao).

### Regras de cada servidor (capitulo 2.8.1, reproduzindo as figuras)

- **BS**: sem capacidade nem periodo efetivos ("seguir exatamente o
  capitulo"). Oferece todas as requisicoes pendentes com prioridade abaixo
  de qualquer periodica. Os campos `duracao` e `periodo` da linha sao
  validados mas ignorados, com aviso na carga.
- **PS**: no inicio de cada periodo a capacidade volta a `duracao`. Sempre
  que o PS tem capacidade e nenhuma requisicao presa nem na fila, a
  capacidade restante e descartada ate o proximo periodo.
- **DS**: no inicio de cada periodo a capacidade volta a `duracao` (sem
  acumular). Preserva a capacidade durante o periodo mesmo sem requisicoes.
- **SS**: comeca com capacidade cheia. O intervalo ativo comeca quando ha
  requisicao pendente para ele e capacidade > 0, e termina quando acabam as
  requisicoes ou a capacidade. O consumido nesse intervalo e reposto em
  `inicio do intervalo + periodo` (regra proposta pelo Vinicius e aceita
  pelo professor para varias CPUs). Pode haver varias reposicoes pendentes.

### Estado do servidor

Fica dentro do TCB do servidor (A.1.3: tudo da tarefa numa estrutura so),
copiado nos snapshots como o resto (DEC-06): capacidade atual, inicio do
periodo corrente, prazo absoluto corrente, reposicoes pendentes do SS e
inicio do intervalo ativo. O job da aperiodica ganha `servedBy` (ID do
servidor ou nulo) e cada `ExecutionSlice` registra o servidor, para o Gantt.

### Termino da simulacao

**Decisao da equipe**: servidores nao tem limite de 10 periodos e nao
contam para o termino. A simulacao termina quando todas as tarefas que nao
sao servidores terminaram. Reposicoes futuras de capacidade contam como
atividade futura na deteccao de falta de progresso (DEC-49), para uma
requisicao esperando reposicao nao ser tratada como bloqueio.

## Teste de escalonabilidade (B.3)

- Utilizacao: periodicas `C/P`; servidores PS, DS e SS `C/P`; BS 0 (nao tem
  capacidade); esporadicas sem servidor `C/|periodo|`; aperiodicas nao
  entram (nao tem periodo).
- Teto (Professor: teto do algoritmo vezes o numero de CPUs):
  EDF `U <= m`; RM `U <= m * n * (2^(1/n) - 1)`, com `n` = numero de termos
  somados.
- **Pendente com o professor**: esporadica atendida por servidor entra com
  `C/min` ou ja esta coberta pelo servidor; DS e SS entram como `C/P`
  simples. Proposta: coberta pelo servidor; `C/P` simples (o exemplo do
  professor so passa no teste assim).
- Momento: na carga, tarefa por tarefa na ordem do arquivo; na inclusao
  durante a simulacao; e em edicoes que mudam a utilizacao ou o teto
  (duracao, periodo, CPUs, algoritmo).
- Tarefa reprovada e recusada (capitulo 2.3.2, garantia dinamica); as ja
  aceitas ficam. Na carga, as demais linhas seguem carregando e a recusa
  aparece como aviso com os numeros do teste (U antes, U com a tarefa,
  teto). Edicao reprovada vira `EditRefusal` com o mesmo detalhe.
- A interface mostra U e o teto vigentes e diz que o teste e suficiente, nao
  exato.
- **Consequencia a avisar**: cenarios de sobrecarga da Parte A (demo 07 e o
  arquivo do professor, U = 1,02 em EDF com 1 CPU) passam a carregar com a
  ultima tarefa recusada.

## Gantt e inspecao (B.4, REQ-09)

- O servidor tem linha propria, na ordem de ID como qualquer tarefa.
  Enquanto pelo menos uma requisicao sua executa, a linha mostra execucao
  na cor do servidor com hachura, e o rotulo traz as CPUs usadas.
- A linha da aperiodica ou esporadica mostra a execucao na cor dela com
  borda tracejada grossa quando servida, e solida quando concorre
  diretamente. O rotulo do trecho cita o servidor.
- Marcadores novos: reposicao de capacidade e capacidade esgotada, na linha
  do servidor. Chegada e termino das requisicoes reusam os marcadores de
  ativacao e conclusao.
- Legenda e SVG exportado incluem tudo isso (modelo comum, DEC-50).
- Inspecao: capacidade atual, proxima reposicao, intervalo ativo do SS,
  fila compartilhada em ordem, servidor de cada requisicao, U e teto.

## Edicao durante a simulacao (A.3.1, A.3.4)

**Decisao da equipe, pelo prazo da defesa**:

- Inclusao de periodica, aperiodica e esporadica passa pelo teste.
- Cor de qualquer tarefa continua editavel.
- Mudar capacidade, periodo ou prazo de servidor, incluir ou excluir
  servidor e mudar o tipo de uma tarefa (periodo cruzando 0) sao
  recusados com o motivo "nao suportado durante a simulacao; altere o
  arquivo e recarregue". O enunciado aceita recusa justificada.
- Suspender uma requisicao presa a servidor a tira da oferta sem soltar o
  servidor; suspender e retomar o proprio servidor sao aceitos, e forcar
  requisicao servida e aceito: o servidor a oferece (#184). Forcar ou concluir
  um servidor continua recusado (DEC-56).

## Empacotamento

`scripts/build-submission.mjs` junta os modulos em arquivos planos com
mapeamento manual. Todo modulo novo do nucleo entra em um dos grupos
existentes (`scheduling.ts` para servidores e teste, `config.ts` para o
parser) e a entrega continua com no maximo 20 arquivos (Professor:
limite do Moodle). `verify-submission.config.mts` ainda aponta para o
layout antigo e precisa ser corrigido.

## Abordagens consideradas

| Abordagem                                                                      | Troca                                                                              | Escolha                                                         |
| ------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| Servidor como job que empresta a CPU a uma aperiodica                          | Simples no motor atual, mas so uma CPU por servidor                                | Descartada: o professor exigiu capacidade global em varias CPUs |
| Servidor como orcamento; a aperiodica concorre com a prioridade do servidor    | Mantem o invariante de job e as politicas trocaveis; precisa de estado novo no TCB | **Escolhida**                                                   |
| Escalonador em dois niveis (servidores escolhem antes, politica global depois) | Mais fiel ao texto 2.2, mas duplica o desempate e quebra A.4.2                     | Descartada                                                      |
| 1 tick = 1 unidade com oferta limitada pela capacidade                         | Nada da Parte A muda; figuras fracionadas ficam aproximadas                        | **Escolhida pelo usuario**                                      |
| Meio tick                                                                      | Reproduz as figuras; converte unidades em todo o app                               | Descartada pelo usuario                                         |

## Verificacao

- Testes de unidade por regra: tipos de linha, esporadicas e suas recusas,
  teste de escalonabilidade (aceita, recusa, tetos RM/EDF com m CPUs).
- Testes de aceitacao com as figuras 2.14 a 2.17 em versao inteira (valores
  dobrados quando a figura usa meios), conferindo o Gantt tick a tick.
- Capacidade nunca negativa e nunca ultrapassada, entra em
  `findInconsistencies` e e checada a cada passo.
- Retroceder e avancar com servidores reproduz o mesmo resultado (REQ-04).
- Gates: `npm test`, `npm run lint`, `npm run typecheck`; entrega com 20
  arquivos gerada e testada no pacote.

## Ordem sugerida (4 dias)

0. Rodar o arquivo de prazos que o professor publicou (EDF;2;1) e corrigir o
   que estiver errado na Parte A antes de construir em cima.
1. Carga: tipos, esporadicas, servidor por ID, revogar DEC-29, teste de
   escalonabilidade na carga.
2. Aperiodicas e esporadicas sem servidor no motor.
3. Motor de servidores com BS, PS e DS, mais figuras 2.14 a 2.16.
4. SS e figura 2.17.
5. Gantt, legenda, SVG e inspecao.
6. Edicao limitada, documentacao (REQ/DEC/plano) e entrega em 20 arquivos.

## O que fica para quem implementa

Nomes de tipos e funcoes, divisao em modulos dentro dos grupos da entrega,
formato exato das mensagens, desenho fino de hachura e borda, e a ordem dos
eventos novos dentro do tick (seguindo DEC-22).

## Perguntas ainda abertas com o professor

1. Prioridade da aperiodica sem servidor no RM e no EDF sem prazo.
2. Esporadica servida entra no teste? DS e SS como `C/P`?
3. Intervalo minimo violado: erro ou aviso?
4. Mutex, E/S e comunicacao estao fora da Parte B?
5. Desempate de A.4.3 entre servidor e periodica de mesma prioridade (demo 11,
   `sS1` e `t01` em t = 0 e t = 10): vale o prazo da requisicao oferecida (hoje),
   o prazo do periodo do servidor ou so o do job periodico, com sorteio? Texto
   exato e opcoes em [DEC-63](../../architecture.md#dec-63-desempate-entre-servidor-e-periodica-de-mesma-prioridade-a43)
   (proposta).
