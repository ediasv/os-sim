# Cenarios de demonstracao (Projetos A e B)

Arquivos de configuracao no formato do REQ-06 (`algoritmo;quantum;qtde_cpus`,
depois `id;cor;ingresso;duracao;periodo;prazo;lista_eventos`), para abrir pelo
seletor de arquivo do aplicativo nas Defesas A e B (enunciado A.3.3.7). O formato nao
define comentarios, entao as descricoes ficam aqui. Os arquivos nao entram no
pacote do aplicativo; ficam no repositorio.

Cada arquivo e lido do disco, carregado e simulado por
[`src/main/demoConfigs.test.ts`](../src/main/demoConfigs.test.ts), que confere
os resultados abaixo. Os instantes foram derivados a mao das regras (DEC-04,
DEC-09, DEC-16, DEC-18, DEC-22) e das figuras 2.5 e 2.6 do enunciado.
`[a, b)` e o intervalo executado: de `a` ate `b`, sem incluir `b`. Tarefas
sao citadas por ID; `J(t, i)` e o job `i` da tarefa `t`, contado de 0.

**Nao verificado:** a conferencia de cada cenario na interface do aplicativo e
o roteiro de edicao e retrocesso. Dependem de E3 e E5 (#23 a #28, #36 a #40) e
continuam pendentes na #45.

## Ordem sugerida e resultado esperado

| Arquivo                              | O que mostra                                                                                                                                         | Resultado esperado                                                                                                                                                                                                                                                                                                                               |
| ------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `01-rm-figura-2-5.txt`               | RM, 1 CPU, tabela 2.1 (A, B, C), quantum 100.                                                                                                        | Ate t=360: C = J(3,0) e preemptada em 100, 150 e 200 por A e B; C conclui em 240; CPU desligada em [240, 300); nenhuma perda de prazo nem quantum vencido.                                                                                                                                                                                       |
| `02-edf-figura-2-6.txt`              | EDF, 1 CPU, utilizacao 100%, quantum 25.                                                                                                             | Ate t=55: nenhuma perda de prazo; B = J(2,0) e preemptada em 20 e executa [10, 20) e [30, 45); A executa [0, 10), [20, 30) e [45, 55).                                                                                                                                                                                                           |
| `03-rm-figura-2-6.txt`               | Mesmas tarefas sob RM.                                                                                                                               | Perda de prazo de J(2,0) em t=50, registrada antes da ativacao de J(2,1) no mesmo instante; B ainda executa [50, 55) e conclui em 55.                                                                                                                                                                                                            |
| `04-multi-cpu-desliga-religa.txt`    | RM, 2 CPUs, CPU desligada e religada, preempcao na CPU de menor prioridade.                                                                          | Ate t=13: preempcao de J(2,0) na CPU 2 em t=2; J(2,0) retoma na CPU 1 em t=4; CPU 2 desligada em [4, 12), CPU 1 em [8, 12); ambas religadas em 12.                                                                                                                                                                                               |
| `05-preempcao-quantum-sorteio.txt`   | RM, quantum 2, 1 CPU: sorteio de empate, preempcao e quantum vencido.                                                                                | Ate t=14: um `tie-break` em t=0 entre J(3,0) e J(4,0), cujo vencedor executa [0, 2) e o outro em [2, 3) e [5, 6); J(2,0) preempta em 3; J(1,0) executa [6, 10) com quantum vencido em 8 e 10; em 10 J(2,1) a preempta e J(1,0) retoma em [12, 14). O vencedor depende da semente fixa (DEC-27).                                                  |
| `06-aperiodica-periodo-zero.txt`     | Tarefas 1 (periodo vazio) e 2 (periodo 0) sao aperiodicas (DEC-53, que revoga o periodo padrao de DEC-29): um job cada, abaixo da periodica 3 no RM. | Carrega sem avisos. Ate t=21: ativacoes em 0 (tarefas 1 e 3), 2 (tarefa 2), 8 e 16 (tarefa 3); execucao 3 em [0, 2), 1 em [2, 6), 2 em [6, 8), 3 em [8, 10), 2 em [10, 11), 3 em [16, 18); CPU desligada em [11, 16); nenhuma perda de prazo.                                                                                                    |
| `07-sobrecarga-prazo-perdido.txt`    | Sobrecarga (DEC-10): prazo 3 menor que a duracao 5 e carga acima de 100%. Carrega sem erro.                                                          | Ate t=12: perdas de prazo de J(3,0) em 3, J(2,0) em 6 e J(2,1) em 12; os jobs atrasados continuam e J(2,0) conclui em 12.                                                                                                                                                                                                                        |
| `08-simulacao-longa.txt`             | 5 tarefas, 10 jobs cada, 2 CPUs, para exportar um Gantt longo. Aprovar uma simulacao finita nao prova escalonabilidade.                              | Termina em t=457 (ultima ativacao em 450, mais duracao 7); 10 jobs por tarefa; nenhuma perda de prazo. Simulacoes longas custam memoria (DEC-30); esta usa cerca de 460 ticks.                                                                                                                                                                   |
| `09-erros-diagnosticos.txt`          | Arquivo rejeitado com varios problemas semanticos, cada um com linha, campo e valor (DEC-19).                                                        | 6 diagnosticos, em ordem: linha 1 `quantum` (0); linha 3 `ingresso` (-1) e `cor` (E41A1C, ja usada pela 1ª tarefa); linha 4 `duracao` (0), `prazo` (0) e `id` (1, ja usado pela 1ª tarefa).                                                                                                                                                      |
| `10-erros-sintaxe.txt`               | Erros de sintaxe: enquanto houver linha quebrada, so eles aparecem (DEC-19).                                                                         | 2 diagnosticos: linha 3 `ingresso`, valor "x" (esperado um numero); linha 4 `prazo` ausente (esperados 6 campos, recebidos 5).                                                                                                                                                                                                                   |
| `11-projeto-b-exemplo-professor.txt` | Exemplo do professor para o Projeto B (RM, quantum 2, 1 CPU): servidores `sS1` e `Ps02`, esporadicas `15` e `esp02`, aperiodicas com prazo.          | Carrega sem erro, sem aviso e sem recusa no teste de escalonabilidade (U = 0,667 <= 0,757, com as esporadicas cobertas pelos servidores). `15` tem 4 instantes (0, 11, 21, 47) e `esp02` tem 6 (7, 10, 13, 30, 37, 41); os servidores nao geram jobs ate o motor de servidores entrar. E copia de `docs/references/caso-teste-rt-b-exemplo.txt`. |

| `13-prazo-perdido-no-teste.txt` | Perda de prazo que passa no teste (U = 0,45): RM, quantum 4, A (duracao 5, periodo 20, prazo 3) e B (duracao 2, periodo 10). Carrega as duas tarefas. | Ate t=12: B executa [0, 2), A [2, 7) e B [10, 12); perda de prazo de J(A,0) em t=3 (a marca aparece no Gantt); A continua e conclui em 7. |
| `14-servidor-bs.txt` | BS (figura 2.14): RM, A, B, `BS1` e requisicoes C (ingresso 5) e D (12). | Dois avisos de campo ignorado em `BS1` (duracao e periodo); sem recusa. Ate t=18: A [0, 4), B [4, 10), A [10, 14), B [14, 16), C servida pelo BS1 em [16, 17) e D em [17, 18). |
| `15-servidor-ps.txt` | PS: A, B, `PS1` (capacidade 2, periodo 10), C (ingresso 10) e D (24). U = 0,7. | Sem aviso. Ate t=31: A [0, 6), B [6, 10), C servida em [10, 12), B [12, 16), A [20, 26), D servida em [30, 31); capacidade descartada em 0 e 20 (fila vazia). |
| `16-servidor-ds.txt` | DS: as mesmas linhas com `DS1`. | Sem aviso. Ate t=27: igual ao PS ate 16; A [20, 24), D servida em [24, 25) (a capacidade foi preservada) e A [25, 27); nada e descartado. |
| `17-servidor-ss.txt` | SS: A (2/10), B (6/28), `SS1` (capacidade 5, periodo 40), C (ingresso 9, duracao 2) e D (16, duracao 2). U = 0,539. | Sem aviso. Ate t=57: A [0, 2), B [2, 8), C servida em [9, 10) e [12, 13) (A preempta em 10), D em [16, 18), A [20, 22); `SS1` recupera 2 em 49 (capacidade 3) e 2 em 56 (capacidade 5). |

**Teste de escalonabilidade (DEC-54):** a carga recusa a tarefa que passaria do
teto de utilizacao (aviso com U antes, U com a tarefa e teto). Por isso `03`
(U = 1,0 sob RM) e `07` (sobrecarga) carregam com as ultimas tarefas recusadas;
o teste de cada um continua rodando o motor sobre o arquivo sem o teste do
carregador, para mostrar a perda de prazo. `02` (EDF, U = 1,0) passa.

**O que a interface mostra em `03` e `07` (DEC-62, proposta):** com o teste
ativo, `03` carrega so a tarefa 1 (a 2 e recusada, U 1,0 contra o teto
0,828) e `07` so a tarefa 1 (as tarefas 2 e 3 sao recusadas). Cada recusa
aparece como aviso com U antes, U com a tarefa e teto. Logo, a perda de prazo de
J(2,0) em t=50 (`03`) e as perdas em 3, 6 e 12 (`07`) **nao aparecem** pela
interface; elas so existem nos testes, que rodam o motor sem o teste do
carregador. Para ver uma perda de prazo na interface use `13`; para ver cada
servidor executando requisicoes use `14` a `17`. Se o usuario preferir variantes
de `03` e `07` que passem no teste, os arquivos `13` a `17` continuam validos.
As entradas das figuras 2.15 e 2.17 (`servers.figures.test.ts`) perdem o servidor
sob RM na carga (PS1: U 0,800 com a tarefa 1,000, teto 0,780); por isso `15` a `17`
usam cargas menores. Ao recusar um servidor o aviso diz que as aperiodicas
e esporadicas passam a concorrer direto com as periodicas (DEC-55).

Para ver os problemas semanticos de `10` depois de corrigi-lo, corrija as duas
linhas e recarregue.
