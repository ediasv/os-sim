# Especificacao dos Projetos A e B

## Escopo e fontes

Implementar um simulador preemptivo de tempo compartilhado com tarefas
periodicas, multiplas CPUs, RM e EDF. O Projeto B (REQ-11 em diante) estende a
Parte A com tarefas aperiodicas, esporadicas, servidores e teste de
escalonabilidade; o desenho aprovado esta em
[Desenho do Projeto B](superpowers/specs/2026-12-03-projeto-b-design.md) e a
primeira fatia entregue e a carga do arquivo e os tipos de tarefa (REQ-11).
Comecar pelo nucleo e testes; construir a interface depois.
DM, mutex, E/S e comunicacao nao fazem parte desta entrega.

- [Enunciado v0.7](references/objetivo-do-trabalho.pdf): fonte normativa dos requisitos
  (Projeto B nas paginas 9 e 10).
- [Escalonamento de tempo real](references/como-funciona-escalonamento-em-tempo-real.pdf):
  referencia teorica, especialmente secoes 2.2, 2.4 e 2.5.3.
- [Arquitetura e decisoes](architecture.md): como atender aos requisitos.
- [Plano e andamento](plan.md): estado das entregas, nao da especificacao.

Requisitos abaixo sao obrigatorios. Decisoes de interpretacao estao identificadas
como aceitas ou propostas na arquitetura; nao substituir o enunciado por uma
hipotese silenciosamente. Aprovacao de uma simulacao finita nao constitui prova
de escalonabilidade para todas as ativacoes futuras.

## Requisitos e criterios de aceitacao

### REQ-01: Relogio e execucao preemptiva

Fonte: gerais 1; A.1.1, A.1.4.

- Relogio global em ticks inteiros, independente do tempo real.
- Examinar acoes relevantes a cada tick; respeitar ingresso e duracao.
- Interromper e retomar preservando progresso, trabalho restante e prazo do job.
- Aceitacao: executar, interromper e retomar um job sem reiniciar sua execucao.

### REQ-02: Multiplas CPUs e fila global

Fonte: gerais 2; A.1.2.

- Quantidade inteira positiva configuravel; sem teto arbitrario de 16 CPUs.
- Uma fila global; nao deixar CPU desligada havendo trabalho elegivel.
- Desligar logicamente CPUs sem trabalho; registrar e exibir seus intervalos.
- Aceitacao: distribuir jobs distintos entre CPUs, sem duplicar um job, e
  reativar uma CPU quando surgir trabalho elegivel.

### REQ-03: Tarefas, ativacoes e termino

Fonte: A.1.3, A.1.4; A.4.4 para aperiodicas no Projeto A.

- Um TCB por tarefa concentra suas caracteristicas e registros de ativacoes.
- Cada ativacao e um job separado, com identidade, progresso e prazo proprios.
- Tarefa periodica gera no maximo dez jobs. Tarefa aperiodica (periodo zero
  ou ausente) gera um unico job no ingresso (DEC-09) e fica com periodo 0 no
  TCB: a carga nao aplica mais o periodo padrao (DEC-29 revogada por DEC-53).
  Tarefa esporadica gera um job por instante da sua lista (REQ-11); servidor
  nao gera job proprio. As telas ainda rejeitam periodo zero (outra fatia).
- Todo job executa ate completar a duracao, mesmo com prazo perdido; a tarefa
  termina quando seu ultimo job conclui.
- Aceitacao: ativar conforme ingresso e periodo, mantendo jobs anteriores intactos
  quando novas ativacoes chegarem; nao gerar 11a ativacao periodica nem segunda
  ativacao aperiodica. Ver DEC-02 para elegibilidade sequencial.

### REQ-04: Modos de execucao e historico

Fonte: gerais 4; A.1.5 a A.1.5.3.

- Passo a passo permite inspecionar sistema e tarefas, avancar e retroceder.
- Guardar estado de cada passo na memoria e restaurar relogio e contexto completo.
- Execucao completa apresenta apenas o resultado final, sem exigir renderizar
  passos intermediarios.
- Aceitacao: voltar a um estado anterior e avancar novamente sem alterar os
  resultados ja registrados, inclusive sorteios.

### REQ-05: Configuracao e edicao

Fonte: gerais 4; A.3.1, A.3.2, A.3.4.

- Oferecer valores padrao substituiveis pelo arquivo e pela interface; valores e
  limites validos em DEC-10.
- Permitir configurar sistema e editar caracteristicas/estado de qualquer tarefa
  durante a simulacao, respeitando validacao semantica.
- Rejeitar alteracoes invalidas com motivo claro, sem aplicacao parcial. No
  Projeto B, a inclusao de tarefa e as edicoes que mudam a utilizacao passam
  pelo teste de escalonabilidade (REQ-12, DEC-59); mudar o tipo de uma tarefa
  e mexer em servidor sao recusados com motivo (DEC-56).
- Aceitacao: editar no passado descarta o futuro anterior e recalcula a partir do
  estado editado; edicao invalida preserva integralmente o estado.

### REQ-06: Arquivo texto

Fonte: A.3.3 a A.3.3.7.

```text
algoritmo_escalonamento;quantum;qtde_cpus
id;cor;ingresso;duracao;periodo;prazo;lista_eventos
```

- Pelo menos cabecalho e uma tarefa, sem limite arbitrario de tarefas.
- IDs unicos (sem distincao de caixa), texto livre nao vazio, sem `;` nem
  quebra de linha, ate 32 caracteres (DEC-48); cores RGB hexadecimais
  distintas por tarefa.
- Strings sem distincao entre maiusculas/minusculas; aceitar `;` final opcional
  (DEC-20).
- Ignorar espacos irrelevantes e linhas em branco; nao remover separadores ou
  conteudo interno do campo de eventos indiscriminadamente.
- Periodo zero ou ausente (campo vazio na sua posicao, DEC-31) indica tarefa
  aperiodica e permanece 0; periodo negativo indica tarefa esporadica
  (REQ-11, DEC-53). Revoga o periodo padrao com aviso de DEC-29 e o erro de
  periodo negativo. Faixas dos demais campos e campos opcionais em DEC-10.
- Carregar arquivo de qualquer nome/caminho escolhido pelo usuario.
- Cancelar a escolha do arquivo nao e erro (DEC-19).
- Arquivo em UTF-8, com ou sem BOM; outra codificacao e rejeitada como falha
  de leitura (DEC-32).
- Preservar a lista de eventos como escrita (A.3.3.5); so a tarefa esporadica a
  le (REQ-11).
- Aceitacao: variantes validas produzem configuracao equivalente; erros indicam
  linha/campo/valor/motivo conforme DEC-19, e falhas de acesso explicam o
  problema ao usuario sem serem confundidas com erros de conteudo.

### REQ-07: Politicas e desempates

Fonte: A.4 a A.4.3.

- Implementar RM preemptivo (menor periodo) e EDF preemptivo (menor prazo absoluto).
  No RM, tarefa aperiodica e esporadica tem a menor prioridade (DEC-17,
  DEC-53), enquanto os servidores nao executam; no EDF usam o proprio prazo
  absoluto, infinito quando o prazo e 0 (REQ-08).
- Politica substituivel, sem reescrever o ciclo de simulacao.
- Em empate de prioridade: quem executava antes da selecao, prazo, ingresso,
  menor duracao e sorteio, nessa ordem; prazo, ingresso e duracao do job
  (DEC-16, revista por DEC-37). Sem desempate escondido pelo ID.
- Registrar sorteio para marcacao no instante em que o escolhido (re)executar;
  todo sorteio e registrado, inclusive quando o escolhido continua executando
  (DEC-27).
- Quantum limita uma fatia; vencimento devolve job incompleto a fila e reavalia,
  podendo selecionar o mesmo job. DEC-03 registra a interpretacao adotada; o job
  com fatia vencida mantem o primeiro desempate (DEC-18).
- O teste de escalonabilidade por utilizacao passou a ser obrigatorio no
  Projeto B (REQ-12, DEC-54); DEC-26 esta revogada. O teste e suficiente, nao
  exato, e o texto que o citar deve dizer isso.
- Aceitacao: politica de teste valida o motor independentemente de RM/EDF; testes
  separados conferem prioridades, preempcoes e cada nivel de desempate.

### REQ-08: Prazos

Fonte: A.3.3, definicao de prazo.

- Prazo relativo contado desde cada ativacao; prazo absoluto = ativacao + prazo.
- Espera, suspensao e preempcao nao pausam o prazo.
- Registrar perda de prazo sem descartar o job; continuar ate completar duracao.
- Prazo 0 e aceito so para tarefa aperiodica e esporadica e significa "sem
  prazo": o job tem prazo absoluto infinito, nunca registra perda de prazo e
  fica depois de todo prazo finito no EDF (DEC-53). Prazo >= 1 vale para os
  demais tipos.
- Aceitacao: conclusao exatamente no prazo e valida; job ainda incompleto no
  prazo recebe um unico registro de falha por ocorrencia (DEC-04).

### REQ-09: Gantt e exportacao

Fonte: gerais 3; A.2.1 a A.2.5.

- Exibir execucao na cor da tarefa, pronta sem preenchimento e suspensa em preto
  com padrao distinto; identificar CPU em cada trecho executado.
- Marcar ingresso, termino, perda de prazo, sorteio e demais eventos relevantes
  em seus instantes exatos, com elementos distintos e legenda.
- Menor ID mais proximo do eixo X; IDs decrescentes de cima para baixo, na
  ordem natural de DEC-48 (numeros por valor, depois texto).
- Atualizar a cada passo no modo interativo e exibir resultado no modo completo.
- Exportar imagem da simulacao inteira, nao captura da janela nem apenas area
  visivel, sem teto arbitrario de tempo. Formato SVG definido em DEC-08.
- Projeto B (B.4, DEC-58): mostrar quando o servidor executa (hachura, com as
  CPUs usadas) e quando a aperiodica ou esporadica executa (borda tracejada se
  servida, solida se concorre direto), com marcadores de reposicao e de
  capacidade esgotada e entradas de legenda proprias.
- Aceitacao: exportacao inclui todos os intervalos, tarefas, CPUs e legenda,
  mesmo quando a tela precisa de rolagem ou zoom.

### REQ-10: Distribuicao, clareza e documentacao

Fonte: gerais 5 e 6; A.5.

- Aplicativo empacotado executa sem instalar runtime/bibliotecas extras.
- Interface intuitiva e erros com explicacao clara.
- Comentar componentes, funcoes e justificativas relevantes de implementacao.
- Aceitacao: testar entrega empacotada em ambiente-alvo sem Node instalado;
  documentar verificacao. Build configurado nao significa distribuicao validada.

## Projeto B

Fonte normativa: enunciado v0.7, Projeto B (paginas 9 e 10), e respostas do
professor registradas no [desenho](superpowers/specs/2026-12-03-projeto-b-design.md).
Esta secao cobre a primeira fatia: carga e tipos. O teste de escalonabilidade, o motor de servidores,
o Gantt dos servidores e a edicao ficam para as proximas fatias. Itens que
mudam a Parte A: DEC-29 (revogada na carga), REQ-06 e REQ-08 (acima).

### REQ-11: Tipos de tarefa e carga do Projeto B

Fonte: B.1.1 a B.1.3, B.2; professor (limite de 100 instantes).

- O tipo de cada linha e derivado na carga e guardado na definicao da tarefa
  (DEC-53): servidor se o ID casa `BS`, `PS`, `DS` ou `SS` seguido de ao menos
  um digito, sem distinguir caixa (`PS`, `PSa` e `PS1x` nao sao servidores);
  periodica se periodo > 0; aperiodica se periodo = 0; esporadica se
  periodo < 0. O ID de servidor decide o tipo antes do periodo.
- Servidor PS, DS e SS exige periodo >= 1 e duracao (capacidade) >= 1. BS valida
  os campos, mas ignora duracao e periodo, com um aviso por campo na carga.
- Esporadica: `lista_eventos` = inteiros >= 0 separados por virgula, relativos
  ao ingresso; o job k chega em `ingresso + instante_k`; `|periodo|` e o
  intervalo minimo entre chegadas; ate 100 instantes. A carga recusa, com
  linha, campo, valor e motivo (DEC-19): lista vazia, valor invalido ou
  negativo, mais de 100 instantes, ordem nao estritamente crescente e
  diferenca entre consecutivos menor que `|periodo|` (erro, nao aviso:
  proposta aberta com o professor).
- Prazo 0 so em aperiodica e esporadica (REQ-08).
- Servidores entram no TCB sem gerar jobs e nao impedem o termino da
  simulacao. O motor executa BS, PS, DS e SS (REQ-13); sem nenhum servidor no
  arquivo, aperiodicas e esporadicas concorrem diretamente (RM: menor
  prioridade; EDF: proprio prazo, DEC-55).
- Aceitacao: o exemplo do professor
  ([caso-teste-rt-b-exemplo.txt](references/caso-teste-rt-b-exemplo.txt))
  carrega sem erro e sem aviso, com `sS1` e `Ps02` reconhecidos como
  servidores, `15` e `esp02` como esporadicas com seus instantes e as
  aperiodicas com prazo; periodo 0 ou vazio fica 0 e aperiodica; cada regra de
  recusa da lista de eventos tem teste. Verificacao:
  `src/core/taskKind.test.ts`, `src/core/config.test.ts`,
  `src/core/loadConfig.test.ts`, `src/core/taskTypes.simulation.test.ts` e
  `src/main/projectBExample.test.ts`.

### REQ-12: Teste de escalonabilidade

Fonte: B.3; professor (teto do algoritmo vezes o numero de CPUs).

- Utilizacao: periodica `C/P`; servidor PS, DS e SS `C/P`; BS 0; esporadica
  `C/|periodo|` somente se o sistema nao tem servidor; aperiodica nao entra.
  Teto: EDF `m`; RM `m * n * (2^(1/n) - 1)`, com `n` o numero de termos
  somados; sem termos, aceita (DEC-54).
- Na carga o teste roda tarefa por tarefa na ordem do arquivo: a tarefa que
  levaria o conjunto acima do teto e recusada (nao entra) e as demais seguem. Cada
  recusa vira aviso em portugues com a utilizacao antes, a utilizacao com a
  tarefa e o teto. O teste e suficiente, nao exato, e o aviso diz isso.
- Durante a simulacao o mesmo teste julga a inclusao de tarefa e as edicoes de
  duracao, periodo, CPUs e algoritmo; a recusa e uma recusa de edicao com a
  utilizacao antes, depois e o teto. Tarefa concluida deixa de contar (DEC-59).
- Pendente com o professor: esporadica atendida por servidor entra com
  `C/min` ou esta coberta pelo servidor (proposta: coberta); trocar a regra e
  mudar `SPORADIC_COUNTS_WITH_SERVER`.
- Aceitacao: o exemplo do professor passa com U = 0,667 sob o teto RM 0,757
  (n = 4); aceita, recusa e tetos RM e EDF com varias CPUs cobertos em
  `src/core/schedulability.test.ts`; as demos de sobrecarga (03 e 07)
  carregam com as ultimas tarefas recusadas; a inclusao e as edicoes durante a
  simulacao (RM e EDF, varias CPUs, tarefa concluida, atomicidade) em
  `src/core/simulator.edit.schedulability.test.ts`.

### REQ-13: Servidores BS, PS, DS e SS

Fonte: B.2; professor (servidor como tarefa periodica, capacidade global por
servidor, 1 tick = 1 unidade, intervalo ativo do SS para varias CPUs);
capitulo 2.8.1 (apoio). O SS segue DEC-57.

- Requisicoes sao os jobs das tarefas aperiodicas e esporadicas. Com pelo menos
  um servidor no arquivo elas so executam por meio de servidores; sem nenhum
  concorrem diretamente com as periodicas (DEC-55).
- O servidor e uma tarefa periodica: `ingresso` = inicio, `duracao` =
  capacidade, `periodo` = periodo, `prazo` = prazo de cada periodo. Os periodos
  comecam em `ingresso + k * periodo`, sem limite de dez. A prioridade sai do
  algoritmo: RM pelo periodo do servidor; EDF pelo prazo absoluto do periodo
  corrente. O BS fica abaixo de toda periodica, em RM e em EDF.
- A capacidade e global por servidor: requisicoes do mesmo servidor podem
  executar juntas em CPUs diferentes, cada uma gastando 1 unidade por tick. A
  capacidade nunca fica negativa nem e ultrapassada: em cada despacho um
  servidor oferece no maximo a capacidade restante.
- Uma requisicao que executou por um servidor fica presa a ele ate terminar.
  A fila compartilhada ordena requisicoes com prazo por prazo absoluto, depois
  as sem prazo, depois por chegada (FIFO), depois A.4.3.
- BS: sem capacidade nem periodo efetivos. PS: capacidade volta a `duracao` a
  cada periodo e e descartada quando nao ha requisicao para ela. DS: volta a
  `duracao` a cada periodo e e preservada durante o periodo. SS: comeca com
  capacidade cheia; o intervalo ativo abre quando ha requisicao pendente para
  ele e capacidade > 0 e fecha quando uma das duas acaba; o consumido no
  intervalo volta em `inicio do intervalo + periodo`, na quantidade gasta, sem
  passar de `duracao`; varias reposicoes podem estar pendentes (DEC-57).
- Servidores nao contam para o termino; requisicao esperando reposicao e
  atividade futura, nao bloqueio (DEC-49). A edicao recusa, com motivo em
  portugues, alterar ingresso, duracao, periodo ou prazo de servidor, forcar
  ou concluir servidor, exclui-lo e incluir tarefa com ID de servidor; suspender
  e retomar servidor e forcar requisicao servida sao aceitos (#184, DEC-56);
  incluir aperiodica (periodo 0) e esporadica (periodo negativo, com instantes)
  e aceito e passa pelo teste (DEC-59); a cor segue editavel e suspender uma
  requisicao a tira da oferta sem soltar o servidor.
- Aceitacao: as figuras 2.14 (BS), 2.15 (PS), 2.16 (DS) e 2.17 (SS) do
  capitulo, em versao inteira, conferidas tick a tick; o exemplo do professor
  roda ate o fim sem inconsistencia, com as requisicoes atendidas por `sS1` e
  `Ps02`; duas aperiodicas de duracao 3 chegando juntas a um SS de capacidade
  5 em 2 CPUs gastam a capacidade em paralelo e a pendente termina na
  reposicao; retroceder e
  avancar reproduz o mesmo resultado (REQ-04). Verificacao:
  `src/core/servers.simulation.test.ts`, `src/core/servers.sporadic.test.ts`,
  `src/core/servers.figures.test.ts`,
  `src/core/simulator.servers.edit.test.ts`, `src/core/consistency.test.ts` e
  `src/main/projectBExample.test.ts`.
- Fora desta fatia: Gantt, legenda, SVG e inspecao dos servidores.

### REQ-13: Servidores BS, PS, DS e SS

Fonte: B.2; professor (servidor como tarefa periodica, capacidade global por
servidor, 1 tick = 1 unidade, intervalo ativo do SS para varias CPUs);
capitulo 2.8.1 (apoio). O SS segue DEC-57.

- Requisicoes sao os jobs das tarefas aperiodicas e esporadicas. Com pelo menos
  um servidor no arquivo elas so executam por meio de servidores; sem nenhum
  concorrem diretamente com as periodicas (DEC-55).
- O servidor e uma tarefa periodica: `ingresso` = inicio, `duracao` =
  capacidade, `periodo` = periodo, `prazo` = prazo de cada periodo. Os periodos
  comecam em `ingresso + k * periodo`, sem limite de dez. A prioridade sai do
  algoritmo: RM pelo periodo do servidor; EDF pelo prazo absoluto do periodo
  corrente. O BS fica abaixo de toda periodica, em RM e em EDF.
- A capacidade e global por servidor: requisicoes do mesmo servidor podem
  executar juntas em CPUs diferentes, cada uma gastando 1 unidade por tick. A
  capacidade nunca fica negativa nem e ultrapassada: em cada despacho um
  servidor oferece no maximo a capacidade restante.
- Uma requisicao que executou por um servidor fica presa a ele ate terminar.
  A fila compartilhada ordena requisicoes com prazo por prazo absoluto, depois
  as sem prazo, depois por chegada (FIFO), depois A.4.3.
- BS: sem capacidade nem periodo efetivos. PS: capacidade volta a `duracao` a
  cada periodo e e descartada quando nao ha requisicao para ela. DS: volta a
  `duracao` a cada periodo e e preservada durante o periodo. SS: comeca com
  capacidade cheia; o intervalo ativo abre quando ha requisicao pendente para
  ele e capacidade > 0 e fecha quando uma das duas acaba; o consumido no
  intervalo volta em `inicio do intervalo + periodo`, na quantidade gasta, sem
  passar de `duracao`; varias reposicoes podem estar pendentes (DEC-57).
- Servidores nao contam para o termino; requisicao esperando reposicao e
  atividade futura, nao bloqueio (DEC-49). A edicao recusa, com motivo em
  portugues, alterar ingresso, duracao, periodo, prazo ou estado de servidor,
  exclui-lo, incluir tarefa com ID de servidor e forcar requisicao; incluir
  aperiodica (periodo 0) e esporadica (periodo negativo, com instantes) e
  aceito e passa pelo teste (DEC-59); a cor segue editavel e suspender uma
  requisicao a tira da oferta sem soltar o servidor (DEC-56 item 9).
- Aceitacao: as figuras 2.14 (BS), 2.15 (PS), 2.16 (DS) e 2.17 (SS) do
  capitulo, em versao inteira, conferidas tick a tick; o exemplo do professor
  roda ate o fim sem inconsistencia, com as requisicoes atendidas por `sS1` e
  `Ps02`; duas aperiodicas de duracao 3 chegando juntas a um SS de capacidade
  5 em 2 CPUs gastam a capacidade em paralelo e a pendente termina na
  reposicao; retroceder e
  avancar reproduz o mesmo resultado (REQ-04). Verificacao:
  `src/core/servers.simulation.test.ts`, `src/core/servers.sporadic.test.ts`,
  `src/core/servers.figures.test.ts`,
  `src/core/simulator.servers.edit.test.ts`, `src/core/consistency.test.ts` e
  `src/main/projectBExample.test.ts`.
- Fora desta fatia: Gantt, legenda, SVG e inspecao dos servidores.

## Questoes abertas antes das entregas afetadas

- Q-01: resolvida em 2026-10-16 por DEC-09 (no maximo dez jobs, todos drenados,
  inclusive atrasados).
- Q-02: resolvida em 2026-11-01 por DEC-37: edicao no tick `t`
  vale ja em [t, t+1) sem mudar o passado; estado por tarefa (pronta,
  executando forcada, suspensa, concluida), aplicado ao job mais antigo
  incompleto; duracao e prazo na proxima ativacao; periodo no calendario e
  na prioridade RM imediata; ingresso so antes da primeira ativacao; cor
  sempre; ID e ticks executados fixos; inclusao pela caixa de dialogo, com
  ingresso escolhido pelo usuario (nao pelo tick atual), e exclusao
  so de tarefa nunca ativada; algoritmo, quantum e CPUs editaveis; eventos
  de suspensao, retomada, forcamento e CPUs para o Gantt. Recusas seguem
  A.3.1 e A.3.4.
- Q-03: resolvida em 2026-10-17 por DEC-19. DEC-10 fixou valores padrao, zero,
  campos ausentes, IDs e limites numericos; DEC-19 define diagnosticos do parser,
  numeracao de linhas, acumulacao de erros e distincao de falhas de acesso.
- Q-04: resolvida em 2026-10-17 por DEC-16: prazo absoluto e instante da
  ativacao do job; duracao da tarefa, como em A.4.3 (nao o trabalho restante).
- Q-05: resolvida em 2026-10-24 por DEC-08 (tarefas em ID decrescente, CPU e job
  em cada trecho, faixas de CPU desligada, SVG). Layout confirmado pelo usuario
  como similar as figuras da secao 6.4 do livro; figuras 2.5/2.6 seguem como
  referencia de comportamento, nao substituem A.2.5.
- Q-06: resolvida em 2026-11-01 por DEC-49: interromper por falta de
  progresso se houver trabalho pendente, nenhum job puder executar e nao
  houver ativacoes futuras; informar tick, motivo e jobs. Preservar todo o
  historico e nao oferecer cancelamento durante a execucao completa.
- Q-07: resolvida em 2026-10-17 por DEC-17 (aperiodica tem a menor prioridade
  RM; aperiodicas empatam entre si).
- Q-08: resolvida em 2026-10-28 por DEC-29 (periodo padrao 15 no Projeto A) e
  superada em 2026-12-03 por DEC-53: no Projeto B o periodo zero e aperiodica
  (B.1.2) e nao recebe padrao.

## Invariantes do nucleo

- Um job executa em no maximo uma CPU por tick.
- Somente o job mais antigo incompleto de uma tarefa pode ser elegivel; suspensao
  da tarefa (DEC-37) nao permite ao posterior ultrapassa-lo.
- Preempcao muda posse da CPU, nao identidade, progresso ou prazo do job.
- Snapshots nao compartilham dados mutaveis com o estado vivo.
- Restauracao inclui configuracao, jobs, CPUs, eventos e estado do sorteio.
- Politicas nao modificam estado; motor e despacho validam suas escolhas.
