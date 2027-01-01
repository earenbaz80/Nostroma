/**
 * The App guide in Portuguese. It lives beside the guide because most long rows
 * are not interface strings: the English catalogue has no id for them. The keys
 * match the English section ids and item names.
 */
import type { GuideTranslation } from './AppGuide.types';

export const GUIDE_PT: GuideTranslation = {
  around: {
    title: 'Como se orientar',
    intro: 'A estrutura que todas as telas compartilham.',
    items: {
      Sidebar: {
        name: 'Barra lateral',
        text: 'A coluna à esquerda lista seus espaços de trabalho, os chats deles, a árvore de tarefas e os destinos fixos no rodapé. O controle no topo a recolhe em uma barra de ícones; as mesmas linhas continuam ali, na mesma ordem, com os nomes em uma dica.',
      },
      'New chat': {
        name: 'Novo chat',
        text: 'Inicia uma conversa vazia no espaço de trabalho atual. Ela aparece na lista desse espaço assim que tem uma mensagem, e o título vem do que você pediu.',
      },
      'Search chats': {
        name: 'Buscar chats',
        text: 'A lupa ao lado de Espaços de trabalho abre um campo que filtra a lista de chats por título enquanto você digita. O × fecha o campo e traz a lista de volta; Escape faz o mesmo.',
      },
      'Workspace name': {
        name: 'Nome do espaço de trabalho',
        text: 'Clique em um espaço de trabalho para recolher ou expandir os chats. O ⋯ ao lado renomeia o espaço, inicia um chat ali, abre as configurações do projeto, compartilha os chats como Markdown, conecta um remoto Git, arquiva, define uma cor ou o remove da barra lateral. Remover nunca apaga a pasta nem os arquivos.',
      },
      'Chat rows': {
        name: 'Linhas de chat',
        text: 'Clique em uma linha para abrir a conversa. Clique com o botão direito nela, ou use o ⋯, para renomear, fixar, arquivar ou excluir o chat. Uma linha em foco também responde à tecla Delete com a mesma confirmação. Chats arquivados continuam localizáveis com Mostrar chats arquivados e podem ser desarquivados no mesmo menu.',
      },
      'Task tree': {
        name: 'Árvore de tarefas',
        text: 'Em Espaços de trabalho, o Quadro de tarefas e cada tarefa agendada. O lápis abre uma tarefa para edição, a lixeira a exclui, e um relógio ao lado do nome indica que a tarefa está desligada. Um ponto indica que ela precisa de atenção.',
      },
      'Fixed destinations': {
        name: 'Destinos fixos',
        text: 'Monitor, Modelos, Workbench, Histórico, Configurações, o perfil atual e Sair ficam no rodapé da barra lateral e não se movem enquanto os chats acima rolam. Cada um abre sua tela ou, no caso do Workbench, o painel à direita; Histórico abre os avisos que já saíram. Habilidades, Perfis e este guia são painéis dentro de Configurações.',
      },
      'Model chip': {
        name: 'Indicador do modelo',
        text: 'A última linha mostra o estado do motor: o ponto e a linha indicam se o modelo está pronto, carregando, ocupado ou não carregado, qual versão e placa de vídeo usa e qual chat trabalha em outra vista. O seletor na caixa de mensagem nomeia o modelo ativo; clique aqui para abrir Modelos. O botão de ejetar ao lado da linha, Descarregar modelo, libera o modelo carregado da memória.',
      },
      'Command palette': {
        name: 'Paleta de comandos',
        text: 'Ctrl+K (Cmd+K no Mac) abre um campo sobre seus chats, telas e ações. Comece uma linha com > para buscar apenas comandos, # para conversas ou @ para espaços de trabalho. Enter executa a linha destacada.',
      },
      History: {
        name: 'Histórico',
        text: 'Os avisos aparecem um de cada vez acima da conversa, sem nunca cobri-la nem ao campo de mensagem. Quando um aviso sai, a linha Histórico no rodapé da barra lateral abre a lista para você lê-lo de novo. A linha aparece quando há um aviso para guardar, e o número ao lado mostra quantos estão salvos. Limpar histórico remove os avisos salvos e fecha o diálogo.',
      },
      'Focus mode': {
        name: 'Modo de foco',
        text: 'Ctrl+Shift+F (Cmd+Shift+F) oculta a barra lateral, as barras e as leituras para deixar só a conversa e a caixa de mensagem. Escape, ou o botão no canto, traz o resto de volta.',
      },
      'Keyboard shortcuts': {
        name: 'Atalhos de teclado',
        text: 'Ctrl+/ (Cmd+/) lista todos os atalhos. A mesma lista pode ser editada em Configurações, em Atalhos de teclado, para mudar uma combinação que conflite com outro aplicativo.',
      },
      'Tour with Nono': {
        name: 'Tour com Nono',
        text: 'Reproduz o tour da primeira vez. Nono mostra cada área do aplicativo, e você pode pular a qualquer momento. Também abre em Configurações → Guia do aplicativo.',
      },
    },
  },
  chat: {
    title: 'Chat',
    intro: 'A conversa, a caixa em que você escreve e o que a resposta pode trazer.',
    items: {
      'Message box': {
        name: 'Caixa de mensagem',
        text: 'Digite sua mensagem; Enter a envia e Shift+Enter começa uma nova linha. O que Enter faz enquanto uma resposta ainda está sendo escrita é escolhido em Configurações, em Enquanto uma resposta é escrita.',
      },
      '+ (Add or open)': {
        name: '+ (Adicionar ou abrir)',
        text: 'Um menu para tudo o que você pode colocar ao lado de uma mensagem: arquivos ou fotos, uma pasta como projeto para trabalhar, um arquivo para abrir na visualização e a lista de comandos de barra. Os anexos aparecem como chips acima da caixa e são enviados com sua próxima mensagem; o × de um chip o remove.',
      },
      Microphone: {
        name: 'Microfone',
        text: 'Dita na caixa de mensagem (Ctrl+Shift+D). Para quando você para de falar ou quando o pressiona de novo; o texto fica onde estava o cursor.',
      },
      Mode: {
        name: 'Modo',
        text: 'Criar executa as ferramentas de que o assistente precisa. Planejar pede primeiro um plano escrito, que você aprova antes de qualquer execução. Missão dá acesso total sem perguntar, e a mensagem inicia um objetivo que continua trabalhando até ser concluído. Ignorar permissões executa ferramentas conectadas sem perguntar a cada passo — use quando confiar na tarefa e quiser que ela termine sem supervisão.',
      },
      'Coding agent runtime': {
        name: 'Motor do agente de código',
        text: 'Os chats novos usam o loop de código próprio da Nostroma. O instalador não inclui o Harness da DeepSeek opcional; para usá-lo, monte o instalador com o overlay do Harness (ou instale o componente separadamente), defina NOSTROMA_AGENT=harness e reinicie a Nostroma. Sem essa variável (ou com NOSTROMA_AGENT=own) e após reiniciar, os chats novos voltam ao loop próprio. Chats existentes mantêm o motor registrado neles.',
      },
      Skills: {
        name: 'Habilidades',
        text: 'Quais habilidades estão ativadas para uso automático. O número ao lado do nome é quantas estão ativas; ao abrir, lista cada uma com seu próprio interruptor, para desligar uma habilidade por um período sem sair do chat.',
      },
      'Reasoning effort': {
        name: 'Esforço de raciocínio',
        text: 'Quanto tempo o modelo pode pensar antes de responder, e o orçamento desse raciocínio. Desligado responde na hora; esforços maiores servem para código difícil e planos longos. Com um modelo de API, usa-se o padrão do provedor.',
      },
      'Model picker': {
        name: 'Seletor de modelo',
        text: 'Mostra quem vai responder: um modelo local (Local) ou um modelo de API. É o lugar principal onde o modelo ativo é nomeado; o indicador da barra lateral guarda só o estado do motor e a versão. Ao abrir, lista os modelos que podem responder agora, um caminho para Modelos para os demais e, enquanto um modelo local estiver carregado, Descarregar modelo para liberar a memória sem apagar o arquivo. Trocar no meio do chat muda quem responde à próxima mensagem; as respostas anteriores ficam como estavam. Cada resposta do assistente mostra acima o modelo que a escreveu.',
      },
      'Model summary': {
        name: 'Resumo do modelo',
        text: 'A caixa no topo de um chat vazio mostra o estado do motor, o motor que serve o modelo e sua janela de contexto; o seletor na caixa de mensagem é onde o modelo ativo é nomeado e trocado. Sem nada carregado, ela oferece Escolha um modelo, que abre a página Modelos.',
      },
      'Nono': {
        name: 'Nono',
        text: 'O assistente ao lado da caixa de mensagem: os olhos seguem o que o chat está fazendo, ele gira enquanto uma resposta chega e acena em verde quando a resposta termina. Clique nele para ver a próxima dica; arraste para movê-lo; clique com o botão direito para escondê-lo. O halo e a lâmpada indicam que ele tem algo a dizer. Cada dica pode ser escondida com Desfazer, e as configurações ficam em Aparência → Leitura e foco → Configurações do Nono.',
      },
      'End-of-turn summary': {
        name: 'Resumo no fim da resposta',
        text: 'Quando uma resposta termina, um cartão pequeno no fim da resposta resume o que foi feito: as ações, os arquivos tocados, cada verificação do projeto como aprovada ou reprovada e os ajudantes que iniciou, com como cada um terminou. Ele fica no chat com a resposta; os cartões de arquivos e verificações continuam abrindo seus detalhes.',
      },
      'While you were away': {
        name: 'Enquanto você não olhava',
        text: 'Ao voltar a um chat depois que a janela ficou oculta, Nono diz em uma linha o que a resposta concluída nesse meio-tempo deixou: arquivos alterados, verificações do projeto aprovadas ou reprovadas, etapas que falharam e ajudantes concluídos. Nunca resume as palavras da resposta. Chats concluídos fora de vista também são contados.',
      },
      'Send and Stop': {
        name: 'Enviar e Parar',
        text: 'Enviar mostra só o ícone; o nome fica em uma dica. Ele envia a mensagem e os anexos. Enquanto uma resposta é escrita, o mesmo botão é Parar: encerra a resposta onde está e mantém o que já chegou. Em uma janela estreita, Parar também mostra só o ícone.',
      },
      'Slash commands': {
        name: 'Comandos de barra',
        text: 'Digitar / na caixa de mensagem abre os comandos que o aplicativo entende, como /compact para resumir uma conversa antiga e /time-skip para testar uma mudança em uma cópia. A lista filtra enquanto você digita; Enter executa o destacado.',
      },
      'Message actions': {
        name: 'Ações da mensagem',
        text: 'Passe o mouse sobre uma mensagem para ver as ações. Copiar leva o texto inteiro. Perguntar de novo reexecuta a última resposta, substituindo-a. Continuar pede outro turno a partir da resposta mais recente. Citar leva uma mensagem para o próximo prompt. Ramificar daqui copia a conversa até esse ponto para um novo chat, deixando o original intacto. Na sua própria mensagem, Editar e perguntar de novo devolve o texto à caixa e o reenvia.',
      },
      'Tool cards': {
        name: 'Cartões de ferramenta',
        text: 'Cada chamada que o assistente faz aparece no histórico com o que executou e o que voltou. No modo Manual, uma chamada que muda algo espera por Aprovar ou Recusar; o cartão então mostra o resultado no mesmo lugar, para a conversa ser lida em ordem.',
      },
      'Plan cards': {
        name: 'Cartões de plano',
        text: 'Uma resposta que propôs um plano o mostra como um cartão: as etapas, o que cada uma toca e um botão para começar. Começar um plano entrega as etapas à mesma conversa, uma após a outra.',
      },
      'Chat tabs': {
        name: 'Abas de chat',
        text: 'Os chats que você abre ficam como abas no topo. O ⋯ lista todas as abas abertas, e o × de uma aba fecha a aba, não o chat: a conversa continua na barra lateral.',
      },
      'Workbench toggle': {
        name: 'Alternador do Workbench',
        text: 'Abre o painel à direita. O selo nele conta os erros que a página no painel encontrou, para uma visualização quebrada ficar visível sem você precisar observá-la.',
      },
      'Theme switch': {
        name: 'Alternador de tema',
        text: 'Alterna entre claro e escuro para a janela inteira. O conjunto completo de temas, incluindo Matrix, Solarized e E-ink, está em Configurações, em Aparência.',
      },
      'Chat options': {
        name: 'Opções do chat',
        text: 'O ⋯ à direita da barra abre Configurações de resposta, a mesma gaveta de amostragem da temperatura do modelo e afins, e Baixar registro da sessão, que salva a conversa inteira como arquivo de texto.',
      },
      'Learn a skill': {
        name: 'Aprender uma habilidade',
        text: 'Transforme esta conversa em uma habilidade salva',
      },
      'Restore files': {
        name: 'Restaurar arquivos',
        text: 'Recoloque um arquivo que o assistente alterou, ou abra Revisar mudanças em um turno para manter ou rejeitar cada bloco do diff',
      },
      'Not copied for undo': {
        name: 'Não copiado para desfazer',
        text: 'Uma cópia para desfazer pode usar até 64 MB. Um único arquivo acima de 8 MB é listado na cópia para desfazer, mas não é copiado, então esse arquivo não pode ser desfeito.',
      },
      'Some files were not saved.': {
        name: 'Alguns arquivos não foram salvos.',
        text: 'Um ponto de restauração pode listar um arquivo que não salvou. A caixa de diálogo nomeia os arquivos que não podem ser recolocados; os outros arquivos ainda voltam. O ponto fica marcado como incompleto.',
      },
      'Jump to latest': {
        name: 'Ir para a mais recente',
        text: 'Quando você rola para cima em uma resposta longa, um botão pequeno aparece na parte de baixo; ele volta à mensagem mais recente. Também avisa quando uma resposta terminou enquanto você lia mais acima.',
      },
      'Readings under the box': {
        name: 'Leituras sob a caixa',
        text: 'Um chip, aberto para o detalhe: quão cheia está a janela de contexto, o que este chat usou de entrada e saída, e onde o tempo foi gasto — raciocínio, escrita e ferramentas. Quando a janela está quase cheia, ele oferece Compactar conversa. Aparece depois da primeira resposta, quando há algo para medir.',
      },
      Subagents: {
        name: 'Subagentes',
        text: 'O botão ao lado das leituras lista os ajudantes que esta conversa iniciou e o estado de cada um. Ao abrir, mostra uma linha por ajudante; um que falhou abre os detalhes registrados pelo host.',
      },
      'Helper work in the chat': {
        name: 'Trabalho dos ajudantes no chat',
        text: 'Cada ajudante iniciado nesta conversa aparece como uma linha própria abaixo da resposta que o iniciou. A linha fechada mostra o nome, o estado, o que está fazendo e os números; aberta, mostra a tarefa recebida, o que fez, o ramo e como terminou. O botão Subagentes ao lado das leituras continua listando todos num só lugar.',
      },
      'Mission bar at the top': {
        name: 'Barra da missão no topo',
        text: 'Enquanto um objetivo ou um plano está em andamento, uma barra fina fica no topo do chat, acima das mensagens e fora da área de rolagem: o objetivo e seu estado, o plano e seu progresso e a etapa em andamento. Pressione a linha do plano para abri-lo. Os controles do objetivo (Pausar, Retomar, Editar e Remover) vão para lá enquanto ele corre; ao concluir o objetivo, a barra volta acima da caixa de mensagem.',
      },
      'Project actions': {
        name: 'Ações do projeto',
        text: 'O botão ao lado das leituras abre as ações do projeto em que este chat está. Auditoria geral pede ao assistente que revise o projeto, execute seus testes, verificações de tipos, linter e build, corrija erros reais e informe o que encontrou e mudou; não faz commit nem push. Guardar alterações lista os arquivos pendentes, mostra suas alterações e guarda os escolhidos em um commit com a mensagem que você escrever. Enviar alterações envia os commits guardados da branch atual para o origin depois que você confirmar. Nada roda até você pressionar o botão correspondente.',
      },
      Vitals: {
        name: 'Sinais vitais',
        text: 'Três porcentagens para este computador — carga do processador, uso da placa de vídeo e RAM do sistema. Enquanto um modelo roda, elas vêm do motor; quando nenhum está carregado, os números de processador e memória vêm da amostra do host, e o da placa vem do driver quando ele responde. Uma leitura que o driver não fornece mostra um traço, não zero. O cursor recolhe a linha em uma palavra.',
      },
    },
  },
  workbench: {
    title: 'Workbench',
    intro: 'O painel à direita, com as ferramentas num trilho, aberto pela barra lateral ou pelo alternador do chat.',
    items: {
      Live: {
        name: 'Ao vivo',
        text: 'A página ou site que a conversa está construindo, servida da pasta do projeto. Recarregar a redesenha, e Seguir projeto a mantém no arquivo que você está editando.',
      },
      Run: {
        name: 'Executar',
        text: 'A amostragem com que o modelo responde: temperatura, top-p e máximo de tokens de saída. Guardar escreve-os no motor e o pedido seguinte usa-os; Restaurar predefinições devolve os valores recomendados.',
      },
      'Start dev server': {
        name: 'Iniciar o servidor de desenvolvimento',
        text: 'O botão Iniciar o servidor de desenvolvimento aparece quando o package.json do projeto tem um script dev, e abrir o Workbench inicia-o automaticamente. Inicia esse script, mostra a saída abaixo da pré-visualização, espera até o endereço local responder e aponta a pré-visualização para esse endereço. Parar o servidor de desenvolvimento termina-o; mudar de projeto ou fechar o Workbench também o termina.',
      },
      'Project bar': {
        name: 'Barra do projeto',
        text: 'A linha acima da pré-visualização: recarrega a página, mostra ou oculta o código, exporta todo o projeto como ficheiro ZIP e publica o projeto no GitHub. Publicar cria o repositório e envia a pasta.',
      },
      'Preview size': {
        name: 'Tamanho da pré-visualização',
        text: 'Computador, tablet ou telefone. A página é composta com a largura desse dispositivo e reduzida para caber no painel, por isso vê-se inteira.',
      },
      Terminal: {
        name: 'Terminal',
        text: 'Um shell que começa na pasta do projeto. Os comandos rodam ali, no espaço de trabalho, não na pasta do aplicativo, então a saída de compilação e os logs ficam com o projeto.',
      },
      Browser: {
        name: 'Navegador',
        text: 'Um navegador dentro da janela: digite um endereço, avance e volte, e abra a página fora quando precisar de um navegador completo. Útil para conferir uma visualização local no endereço que o projeto imprime.',
      },
      Files: {
        name: 'Arquivos',
        text: 'O espaço de trabalho como uma árvore. Clique em um arquivo para visualizá-lo ao lado do chat, Atualizar arquivos para ler a pasta de novo, e Adicionar pasta ou Adicionar do GitHub para trazer outro projeto. A árvore também marca arquivos que o assistente alterou.',
      },
      'Resize and close': {
        name: 'Redimensionar e fechar',
        text: 'Arraste a borda esquerda do painel para alargá-lo; a largura é lembrada. O controle de fechar no topo o recolhe, e o mesmo alternador no chat o traz de volta.',
      },
    },
  },
  models: {
    title: 'Modelos',
    intro: 'O que pode responder, e como chega aqui.',
    items: {
      'Otros modelos GGUF': {
        name: "Outros modelos GGUF",
        text: "O botão Otros modelos GGUF em Modelos abre outros modelos GGUF que funcionam com o seu próprio motor opcional. Sem um projetor de visão usam apenas texto; escolha “Vision projector (optional)” antes de Transferir, ou deixe um ficheiro mmproj junto a um modelo local, para o modelo ler imagens no chat e na API. A saída estruturada nunca é oferecida. Sem um motor compatível, a área mostra “Not available on this computer yet” e não oferece Transferir nem Carregar. Pesquise ou cole um repositório para ver a licença e os ficheiros, ou escolha “Use a local GGUF file…” para adicionar ficheiros que já tenha. Os ficheiros marcados como “not verified for text chat” não são recomendados. Cada modelo instalado tem Carregar ou Descarregar, Definições e Remover; as definições incluem Contexto, CPU ou GPU e “Engine version” com “Newest (automatic)”, a versão anterior retida e qualquer versão fixada pelo modelo. Escolher ou carregar um modelo nunca atualiza o motor. Se o carregamento falhar por uma versão mais nova do motor, a versão é indicada; para voltar sem transferir, escolha a versão anterior ou prima “Use newest (clear pin)” quando a versão fixada não existir para o backend escolhido. Um modelo genérico carregado aparece no Monitor apenas com os seus valores reais e “—” para os que faltam; as imagens só são oferecidas no chat quando o seu projetor de visão está carregado. No topo, Recommended mostra modelos GGUF escolhidos e verificados pela Nostroma, com um botão Transferir; a pesquisa no Hugging Face fica por baixo. A nota de cada modelo segue o idioma da interface. Acima da lista, o seletor Etiqueta (Todas as etiquetas, ou uma etiqueta do modelo: chat, code, small, vision, reasoning) filtra a lista, e o seletor Ordem (Recomendado, Primeiro os que cabem neste PC, Primeiro os menores) a ordena. Quando o relatório de hardware é conhecido, cada linha também diz Cabe na memória ou Precisa de mais memória.",
      },
      'Model family': {
        name: 'Família de modelos',
        text: 'O título no topo de Modelos abre a lista de famílias de modelos. Escolher uma mostra as versões na tabela. Um modelo do feed de atualizações aparece depois das famílias integradas; quando o mecanismo instalado não consegue executá-lo, o menu o lista com o motivo simples e não o oferece.',
      },
      'Model search': {
        name: 'Busca de modelos',
        text: 'O campo de busca acima da tabela de versões procura em todos os modelos e versões por nome, família, tamanho ou ID exato do modelo. As listas filtram por tamanho, família e status (baixado, cabe neste PC ou pode ficar mais lento) e ordenam por ordem do catálogo, tamanho do download ou nome. Escolha um resultado para abrir esse modelo e versão na tabela; Limpar filtros volta à lista simples. O catálogo de modelos não inclui datas de criação, por isso não há filtro por data.',
      },
      'Version table': {
        name: 'Tabela de versões',
        text: 'As versões da família de modelo escolhida ficam em uma única tabela com quatro colunas: Versão, Tamanho, Memória e Ajuste. Tamanho é o download; Memória é a RAM e a memória gráfica de que precisa; Ajuste diz Cabe ou pode rodar mais devagar, com quanto é lido do SSD. As versões recomendadas e baixadas vêm primeiro, Mais versões abre o resto e a linha selecionada fica marcada. Sob o nome da versão, cada linha mostra o modelo base e o ID exato do modelo. Usar seu próprio GGUF… abaixo da tabela escolhe um arquivo local em vez disso. Passe o ponteiro sobre uma versão, ou foque-a pelo teclado, para ver uma dica que diz para que ela é boa e quais são os seus prós e contras.',
      },
      'Conversation context': {
        name: 'Contexto da conversa',
        text: 'O menu Contexto da conversa, abaixo da tabela de versões, define quanto texto o modelo pode ver de uma vez. A maioria das famílias oferece de 8K a 512K e abre em 128K. Um modelo com limite de contexto próprio oferece apenas esse tamanho: Nostra1-Tiny oferece 4K.',
      },
      Load: {
        name: 'Carregar',
        text: 'Lê o modelo na placa de vídeo e o torna o que responde. Carregar substitui o que estava carregado; o aplicativo pergunta antes quando o modelo é maior que a placa e vai transbordar para a memória do sistema.',
      },
      Unload: {
        name: 'Descarregar',
        text: 'Libera a placa sem apagar o arquivo. Faça isso quando outro programa precisar da memória; o modelo continua na lista e carrega de novo em segundos.',
      },
      'Too large': {
        name: 'Grande demais',
        text: 'Um modelo que não cabe nesta placa nem com a memória livre. A linha ainda oferece carregar para nada ficar escondido, mas pergunta antes e informa o custo, porque a resposta será lenta, não impossível.',
      },
      Downloads: {
        name: 'Downloads',
        text: 'Cada download informa o tamanho e aproximadamente quanto tempo vai levar nesta conexão. Um download pode ser pausado e retomado; o arquivo é verificado ao terminar, e um arquivo parcial não é oferecido como modelo.',
      },
      'API models': {
        name: 'Modelos de API',
        text: 'Provedores que você adicionou em Provedor de modelos aparecem aqui como modelos com uma marca de API. Eles respondem sem carregar nada na placa, e cobram a conta do provedor, não esta máquina.',
      },
      'Model folder': {
        name: 'Pasta de modelos',
        text: 'Onde ficam os arquivos de modelo. Pode ser movida em Configurações → Armazenamento; a lista segue a pasta, então um disco externo pode guardar os modelos e o aplicativo continua a vê-los.',
      },
      'Qwen4 35B A3B': {
        name: 'Qwen4 35B A3B',
        text: 'Um modelo com mecanismo próprio, listado depois das outras famílias integradas. São oferecidas todas as 22 quantizações da Unsloth, de UD-IQ1_S (21,3 GB) a UD-Q8_K_XL (62,3 GB); UD-Q4_K_XL e Q8_0 são os tamanhos medidos. Ao instalá-lo, baixa o próprio mecanismo para este computador do feed assinado. Funciona só com texto, sem camada de rascunho, até 128K de contexto.',
      },
    },
  },
  engine: {
    title: 'Mecanismo e ajuste',
    intro: 'O programa que executa o modelo, e as configurações com que ele inicia.',
    items: {
      'Tune model': {
        name: 'Ajustar modelo',
        text: 'Mede configurações do motor neste computador e mantém as mais rápidas. Fica em Modelos para um modelo baixado. Um modelo com o seu próprio motor para a sua forma de modelo, como Nostra1-Tiny, não tem ajustes para otimizar: Ajustar modelo diz isso, não mede nada e não altera nada.',
      },
      'Native engine settings': {
        name: 'Configurações do motor nativo',
        text: 'Os parâmetros que o motor desta máquina entende, agrupados pelo que afetam (Respostas, GPU e memória, Serviço, Leitura de imagens, Ferramentas, Recuperação). Valores em branco usam os padrões do motor, e os que diferem do conjunto recomendado são contados no topo. Fica em Modelos, fora do Modo especialista: Ajustar modelo oferece um conjunto rápido, e este painel permite alterar os parâmetros você mesmo.',
      },
      'Parameters, JSON, MCP tools': {
        name: 'Parâmetros, JSON, ferramentas MCP',
        text: 'Três caminhos para as mesmas configurações: os campos rotulados, o JSON bruto para flags sem campo, e a lista de programas locais e servidores de ferramentas HTTP que o motor pode chamar. Os três editam uma única configuração, então uma mudança em um aparece nos outros.',
      },
      'Search parameters': {
        name: 'Buscar parâmetros',
        text: 'Filtra os campos rotulados por nome ou grupo. Restringe o que é mostrado, nunca o que é salvo.',
      },
      'Context size': {
        name: 'Tamanho do contexto',
        text: 'Quanto da conversa o modelo consegue manter de uma vez. Uma janela maior cabe em chats mais longos e usa mais memória; uma menor deixa memória para o próprio modelo. O chip de contexto do chat informa em relação a este número.',
      },
      'GPU layers': {
        name: 'Camadas da GPU',
        text: 'Quanto do modelo roda na placa de vídeo. Tudo nela é o mais rápido; menos camadas passam parte do trabalho para o processador e deixam tudo mais lento, o que é a forma de encaixar um modelo um pouco grande demais.',
      },
      'Saved settings': {
        name: 'Configurações salvas',
        text: 'Um conjunto nomeado de configurações do motor pode ser salvo e aplicado de novo, para uma configuração rápida para um tipo de trabalho e uma cuidadosa para outro não precisarem ser digitadas outra vez.',
      },
      'Restart engine': {
        name: 'Reiniciar o motor',
        text: 'Para e inicia o motor com as configurações como estão agora. Um modelo que estava carregado é carregado de novo depois; a conversa não é tocada.',
      },
      'Engine install and update': {
        name: 'Instalar e atualizar o motor',
        text: 'O motor é instalado para a placa de vídeo desta máquina, e atualizações são oferecidas quando existe uma compilação mais nova. Até um motor ser instalado, o aplicativo usa um motor simulado, identificado como tal onde é usado.',
      },
    },
  },
  skills: {
    title: 'Habilidades',
    intro: 'Instruções que o assistente aplica sozinho quando sua mensagem corresponde. Você as gerencia em Configurações → Habilidades.',
    items: {
      'The list': {
        name: 'A lista',
        text: 'Uma linha por habilidade com o nome, a descrição e o espaço de trabalho ao qual ela se limita, sob cabeçalhos de grupo: Recomendadas, Integradas, Adicionadas e O que o Nono lembra. Uma habilidade que nunca rodou diz Não usada, o que é a forma mais rápida de notar uma cujos gatilhos são estreitos demais.',
      },
      'Search skills': {
        name: 'Buscar habilidades',
        text: 'Filtra a lista por nome e descrição enquanto você digita. É só um filtro: as habilidades não mudam com a busca.',
      },
      'Available in (All workspaces / one)': {
        name: 'Disponível em (Todos os espaços de trabalho / um)',
        text: 'Todos os espaços de trabalho deixa a habilidade valer em todos. Um espaço de trabalho a restringe àquele projeto, para uma regra sobre as convenções dele não seguir você para outro projeto.',
      },
      'New skill': {
        name: 'Nova habilidade',
        text: 'Escreve uma habilidade aqui: um nome, uma descrição, as palavras ou situações que devem acioná-la, e as instruções em si. As instruções são o que o modelo lê quando aplica, então são escritas como orientações, não como resumo.',
      },
      'About this skill (?)': {
        name: 'Sobre esta habilidade (?)',
        text: 'Explica o que a habilidade faz e quando roda, com as frases de gatilho. As instruções em si ficam no editor dela.',
      },
      'Add skill': {
        name: 'Adicionar habilidade',
        text: 'Traz uma habilidade de uma pasta ou arquivo deste computador, para habilidades escritas em outro lugar. Comunidade lista habilidades publicadas para o Nostroma e instala a que você escolher.',
      },
      'Editing and deleting': {
        name: 'Editar e excluir',
        text: 'Uma habilidade pode ser editada a qualquer momento; a mudança vale a partir da próxima mensagem. A lista segue a pasta de habilidades, então uma habilidade removida dessa pasta sai da lista; o aplicativo não guarda uma segunda cópia.',
      },
    },
  },
  tasks: {
    title: 'Tarefas',
    intro: 'Trabalho que roda em uma agenda, com ou sem você olhando.',
    items: {
      'Board and list': {
        name: 'Quadro e lista',
        text: 'O quadro agrupa as tarefas pelo que precisam de você; a lista mostra as mesmas tarefas na ordem da agenda. Os dois abrem o mesmo editor, então a visão é uma preferência, não um conjunto diferente de tarefas.',
      },
      'New task': {
        name: 'Nova tarefa',
        text: 'Uma tarefa é um prompt, a pasta em que trabalha e quando roda. Escrevê-la é como escrever uma mensagem: diga como é o resultado pronto, porque ninguém estará ali para responder a uma pergunta.',
      },
      Schedule: {
        name: 'Agenda',
        text: 'Com que frequência a tarefa roda — uma vez, a cada hora, diariamente ou em dias escolhidos. O resumo ao lado do campo diz a próxima execução em palavras simples, para um fuso errado ou um a cada minuto acidental aparecer antes de salvar.',
      },
      'Run now': {
        name: 'Executar agora',
        text: 'Roda a tarefa uma vez, imediatamente, sem mudar a agenda. Útil para testar uma tarefa nova antes de deixá-la rodar sozinha.',
      },
      'Enable, edit, delete': {
        name: 'Ativar, editar, excluir',
        text: 'Um relógio ao lado da tarefa significa que ela está desligada: continua na lista, mas não roda. O lápis abre para edição, e a lixeira exclui após uma confirmação. Uma tarefa em execução precisa ser parada antes de poder ser editada ou excluída.',
      },
      'Where results go': {
        name: 'Para onde vão os resultados',
        text: 'Cada execução guarda o próprio resultado: a resposta, os arquivos que mudou e qualquer erro. Abra o resultado pela tarefa, ou continue em um novo chat para o assistente manter o mesmo contexto.',
      },
    },
  },
  monitor: {
    title: 'Monitor',
    intro: 'O que a máquina está fazendo enquanto responde.',
    items: {
      Now: {
        name: 'Agora',
        text: 'A faixa superior diz o que o motor está fazendo agora: a fase, o modelo carregado e a placa em que roda, e os três números que mais se movem. A barra abaixo mostra quanto da resposta foi escrito. Quando nada roda, ela diz que espera uma solicitação. Cada painel traz o nome escrito na vertical na margem esquerda.',
      },
      Speed: {
        name: 'Velocidade',
        text: 'Velocidade de geração e de entrada são os dois números grandes. O gráfico ao lado guarda o último minuto dos dois, e passar o mouse lê o valor naquele momento. Primeiro token, cache reutilizado e número de solicitações ficam sob o gráfico, com a origem dos números ao lado do título.',
      },
      'System health': {
        name: 'Saúde do sistema',
        text: 'Uso da placa de vídeo, memória, temperatura, energia, contexto e cache em um painel. Cada linha tem uma barra e uma marca para o limite da placa, para uma leitura perto do limite aparecer antes de virar problema. Um valor que a placa não informa mostra Indisponível, não zero. Detalhes abre os painéis de modelo, cache e MCP. Dois gráficos de linha sob as linhas guardam o último minuto de carga e temperatura da placa de vídeo.',
      },
      'Expert routing': {
        name: 'Roteamento de especialistas',
        text: 'Um diagrama de onde vieram os especialistas roteados das últimas solicitações: memória da placa gráfica, o enlace PCIe ou o processador e a memória do sistema. As três barras mostram a última solicitação e se movem enquanto o modelo lê ou escreve; as barras pequenas guardam uma coluna por solicitação concluída, a mais nova à direita. Os números vêm do motor quando ele informa onde cada consulta foi atendida.',
      },
      'Recent requests': {
        name: 'Solicitações recentes',
        text: 'Cada solicitação é uma linha: hora, estado, tokens de saída e velocidade. Escolha uma linha para abri-la: tokens de prompt e saída, tokens reutilizados, a origem dos números e, quando falhou, o erro. Todas e Erros filtram a lista, e Mostrar todas acrescenta o resto.',
      },
      'This computer': {
        name: 'Este computador',
        text: 'A faixa sob as solicitações mostra uso do processador, RAM do sistema, leituras de disco e a energia usada desde que o aplicativo iniciou. Cada uma vem da mesma leitura que o painel de saúde usa.',
      },
      Cost: {
        name: 'Custo',
        text: 'Quando um preço de eletricidade é definido em Configurações, Detalhes em Modelo acrescenta quanto a placa de vídeo custou desde que o aplicativo iniciou. Deixe o preço vazio e o custo fica oculto.',
      },
      Screenshot: {
        name: 'Captura de tela',
        text: 'A câmera no canto superior direito salva a tela como imagem, com o modelo, a hora e as mesmas tabelas e números.',
      },
    },
  },
  settings: {
    title: 'Configurações',
    intro: 'Cada painel e o que seus campos decidem. Configurações abre como página completa na barra lateral, com um índice à esquerda.',
    items: {
      'Appearance: Reset': {
        name: 'Aparência: Redefinir',
      },
      GitHub: {
        name: 'GitHub',
      },
      'Appearance → General: Language': {
        name: 'Aparência → Geral: Idioma',
        text: 'O idioma da interface e das palavras do próprio assistente. Vale na hora; um idioma cujo catálogo ainda não foi buscado mostra inglês até chegar.',
      },
      'Appearance → General: While an answer is being written': {
        name: 'Aparência → Geral: Enquanto uma resposta é escrita',
        text: 'O que Enter faz quando você envia enquanto uma resposta ainda está chegando. Esperar deixa seu texto na caixa; Enviar depois da resposta o coloca na fila; Interromper para a resposta e envia a sua agora.',
      },
      'Appearance → General: Sound when work finishes': {
        name: 'Aparência → Geral: Som quando o trabalho termina',
        text: 'Um som curto quando uma resposta longa ou uma tarefa termina, para um trabalho lento não precisar ser vigiado. Uma resposta rápida feita enquanto você olha a janela fica silenciosa; trabalhos longos e trabalhos concluídos em segundo plano tocam.',
      },
      'Appearance → General: Retro sounds': {
        name: 'Aparência → Geral: Sons retrô',
        text: 'Sons retrô curtos para cliques, menus, ações e expressões do Nono. Desligados até você ativá-los.',
      },
      'Appearance → General: Notify me when Nostroma needs an answer': {
        name: 'Aparência → Geral: Avisar quando o Nostroma precisa de uma resposta',
        text: 'Uma notificação da área de trabalho quando o assistente espera uma aprovação e o Nostroma está em segundo plano. É o que torna o modo Manual utilizável enquanto você trabalha em outro lugar.',
      },
      'Appearance → General: Minimise to tray': {
        name: 'Aparência → Geral: Minimizar para a bandeja',
        text: 'Fechar a janela mantém o Nostroma rodando, ao lado do relógio. Sair pelo menu da bandeja o encerra. A configuração vale na próxima vez que o aplicativo iniciar.',
      },
      'Appearance → General: App port': {
        name: 'Aparência → Geral: Porta do aplicativo',
        text: 'A porta que a janela e o endereço local usam. Deixe vazio para o aplicativo escolher uma livre (47831 quando estiver livre). Vale na próxima inicialização, e mudá-la não move seus dados.',
      },
      'Appearance → General: Electricity price': {
        name: 'Aparência → Geral: Preço da eletricidade',
        text: 'O preço de um quilowatt-hora, usado para mostrar quanto custou rodar uma resposta. Deixe vazio para ocultar o custo em todos os lugares.',
      },
      'Appearance → General: Keyboard shortcuts': {
        name: 'Aparência → Geral: Atalhos de teclado',
        text: 'Abre o editor de atalhos. Cada ação pode receber outra combinação, e um atalho que conflita com um existente é informado em vez de vencer silenciosamente.',
      },
      'Appearance → General: Start dev server automatically': {
        name: 'Aparência → Geral: Iniciar o servidor de desenvolvimento automaticamente',
        text: 'Quando o Workbench abre num projeto com script dev, o servidor inicia automaticamente. Ligado por padrão; desligue aqui para iniciá-lo apenas com o botão Iniciar o servidor de desenvolvimento.',
      },
      'Appearance → Reading & focus: Font, Reading size, Spacing': {
        name: 'Aparência → Leitura e foco: Fonte, Tamanho de leitura, Espaçamento',
        text: 'A fonte, o tamanho do texto da conversa e o espaço entre as linhas. Isso muda só a conversa; a interface mantém o próprio tamanho.',
      },
      'Appearance → Reading & focus: Interface size': {
        name: 'Aparência → Leitura e foco: Tamanho da interface',
        text: 'Escala todos os controles, menus e rótulos. Use em uma tela grande ou quando a janela estiver longe; o tamanho de leitura fica separado para aumentar um não aumentar tudo.',
      },
      'Appearance → Reading & focus: Appearance': {
        name: 'Aparência → Leitura e foco: Aparência',
        text: 'O tema. Sistema segue o computador; os temas nomeados (Claro, Escuro, Matrix, Solarized, Norton Commander, E-ink) valem só para o Nostroma.',
      },
      'Appearance → Reading & focus: Background': {
        name: 'Aparência → Leitura e foco: Fundo',
        text: 'O fundo atrás da conversa: o do aplicativo, uma imagem da pasta de papéis de parede, ou uma que você escolher. A imagem é copiada para a pasta do aplicativo, então mover o original não a quebra.',
      },
      'Appearance → Reading & focus: Motion, Transparency': {
        name: 'Aparência → Leitura e foco: Movimento, Transparência',
        text: 'Quanto a interface anima, e se as superfícies são sólidas ou deixam o fundo aparecer. Movimento reduzido também silencia as transições do compositor.',
      },
      'Appearance → Reading & focus: CRT effect': {
        name: 'Aparência → Leitura e foco: Efeito CRT',
        text: 'Linhas de varredura e uma vinheta suave sobre toda a janela, em todos os temas. Ligado por padrão.',
      },
      'Appearance → Reading & focus: Focus reading, Show Nono, Quiet Nono': {
        name: 'Aparência → Leitura e foco: Leitura em foco, Mostrar o Nono, Nono em repouso',
        text: 'Leitura em foco é o que o modo de foco deixa na tela. Mostrar o Nono oculta ou mostra o pequeno companheiro do assistente. Nono em repouso o deixa parado: sem piscar, sem olhar em volta e sem respirar enquanto uma resposta chega. Não cala as dicas; use Silêncio por uma hora, Horário de silêncio ou Ocultar esta dica.',
      },
      'Appearance → Reading & focus: Nono settings': {
        name: 'Aparência → Leitura e foco: Configurações do Nono',
        text: 'Abre uma caixa de diálogo que rola, com os controles do Nono, todas as expressões que ele pode fazer e todas as dicas que ele já mostrou. Os controles abaixo ficam dentro da caixa de diálogo.',
      },
      'Appearance → Reading & focus: Nono: Put Nono back': {
        name: 'Aparência → Leitura e foco: Nono: Colocar o Nono de volta',
        text: 'Devolve o Nono à borda da conversa depois que ele foi arrastado para outro lugar.',
      },
      'Appearance → Reading & focus: Nono: Silence for an hour': {
        name: 'Aparência → Leitura e foco: Nono: Silêncio por uma hora',
        text: 'Impede o Nono de dizer dicas e comentários por uma hora e mantém a cara visível. Enquanto está em silêncio, o botão diz Retomar o Nono e mostra a hora em que ele volta.',
      },
      'Appearance → Reading & focus: Nono: Quiet hours': {
        name: 'Aparência → Leitura e foco: Nono: Horário de silêncio',
        text: 'Impede o Nono de dizer dicas e comentários entre as horas De e Até e mantém a cara visível. Deixe ambas vazias para desligar.',
      },
      'Appearance → Reading & focus: Nono: Corner': {
        name: 'Aparência → Leitura e foco: Nono: Canto',
        text: 'Escolhe onde o Nono fica na conversa: Abaixo ou Acima.',
      },
      'Appearance → Reading & focus: Nono: Reset Nono': {
        name: 'Aparência → Leitura e foco: Nono: Repor Nono',
        text: 'Esquece as dicas que o Nono ocultou ou usou, o que ele já disse e onde fica, e devolve cada preferência ao valor inicial.',
      },
      'Appearance → Reading & focus: Nono: Every tip': {
        name: 'Aparência → Leitura e foco: Nono: Todas as dicas',
        text: 'Lista todas as dicas que o Nono pode mostrar, cada uma com seu interruptor Ocultar esta dica ou Mostrar esta dica. Uma dica oculta nunca mais é mostrada.',
      },
      'Appearance → Reading & focus: Nono: Expressions': {
        name: 'Aparência → Leitura e foco: Nono: Expressões',
        text: 'Todas as expressões que o Nono pode fazer: Ocioso, Curioso, Raciocinando, Aguardando, Concluído, Contente, Ops, Triste, Irritado e Tem algo a dizer para o halo e a lâmpada quando ele tem uma dica ou uma pergunta.',
      },
      'Appearance → Reading & focus: Nono: Moments': {
        name: 'Aparência → Leitura e foco: Nono: Os gestos',
        text: 'Os oito gestos que o Nono faz sozinho: Piscar, Sono, Olho, Ler, Escrevendo, Verificando, Busca e Auxiliar.',
      },
      'Models provider': {
        name: 'Provedor de modelos',
        text: 'As conexões de modelo e suas chaves. Cada conexão adiciona os modelos ao seletor do chat, onde o modelo de um chat é escolhido. Uma chave é guardada neste computador e nunca é mostrada inteira de novo; substituí-la é colar sobre a máscara.',
      },
      Tools: {
        name: 'Ferramentas',
        text: 'Os programas locais e servidores HTTP que o assistente pode chamar como ferramentas, cada um ligado ou desligado. Uma ferramenta alcança apenas as pastas e endereços nomeados na própria configuração.',
      },
      'Project checks': {
        name: 'Verificações do projeto',
        text: 'Depois que o assistente altera um arquivo, ele executa as verificações que o seu projeto já define e lê o resultado. Ativado por padrão; desative em Configurações → Ferramentas. Um turno que altera código não pode terminar como verificado sem uma verificação recente aprovada.',
      },
      'Editor diagnostics': {
        name: 'Diagnóstico do editor',
        text: 'Depois que o assistente altera um arquivo TypeScript, JavaScript ou Python, o editor o verifica e mostra os erros. Para Python, usa pylsp ou pyright quando um deles está instalado. Cada verificação é executada em um ambiente isolado somente de leitura: pode ler arquivos, mas não pode gravá-los. Desativado por padrão; ative-o em Configurações → Ferramentas. Se nenhum editor for encontrado, o turno continua e avisa.',
      },
      'Automatic visual check': {
        name: 'Verificação visual automática',
        text: 'Depois que o assistente altera um arquivo de estilo ou de página, o Nostroma abre a página do projeto no navegador e adiciona ao turno uma imagem de antes e uma de depois. Ele abre o index.html na raiz do projeto. Desativado por padrão; ative-o em Configurações → Ferramentas. Se o navegador ou a página faltar, o turno continua e avisa.',
      },
      'Helper worktrees': {
        name: "Worktrees dos helpers",
      },
      'Helper commits': {
        name: "Commits dos helpers",
      },
      'Recommended coding tools': {
        name: "Ferramentas recomendadas para programação",
        text: "Um botão nas configurações de ferramentas liga o diagnóstico do editor, a verificação visual automática, as worktrees dos helpers e os commits dos helpers, e mantém as verificações do projeto ligadas. Nada é desligado. Cada interruptor continua podendo ser alterado separadamente.",
      },
      'Structured plans': {
        name: "Planos estruturados",
        text: "Permite ao assistente escrever e atualizar um plano no painel de planos compartilhado enquanto trabalha. Desativado por padrão; ative em Configurações → Ferramentas. Manual pergunta antes de alterar o plano e o modo Plano recusa.",
      },
      'GitHub: OAuth App client ID': {
        name: 'GitHub: client ID do OAuth App',
        text: 'O client ID do OAuth App registrado para o Nostroma. Ative o Device Flow nesse aplicativo; o client secret não é usado e nunca é guardado. Cada perfil mantém o próprio login.',
      },
      Storage: {
        name: 'Armazenamento',
        text: 'Onde ficam modelos, chats e arquivos baixados, quanto espaço ocupam, e como movê-los para outra pasta ou disco. Alterar diretório abre o campo Caminho do diretório e Escolher pasta abre a janela de pastas do sistema para escolhê-la. Mover copia primeiro e troca quando a cópia termina. Sob cada nome na lista Modelos baixados está o ID exato do modelo, como em Modelos.',
      },
      'AppContainer toolchain cache': {
        name: 'Cache de ferramentas do AppContainer',
        text: 'No Windows, esta parte de Armazenamento mostra as cópias do Node e do Python usadas pelos comandos isolados, com o tamanho e a quantidade de arquivos. Verificar cache lê o cache de novo. Limpar cache pede confirmação e depois apaga as cópias; os comandos do agente em curso têm de terminar primeiro, e o próximo comando isolado recria o cache. Projetos, chats e arquivos de modelos não são alterados.',
      },
      Engine: {
        name: 'Mecanismo',
        text: 'Os motores instalados, seus backends e a verificação de atualização do motor. Instalar para outra placa de vídeo, ou reinstalar depois de uma mudança de driver, acontece aqui.',
      },
      Server: {
        name: 'Servidor',
        text: 'O endereço compatível com OpenAI e a chave que outros aplicativos usam, o túnel que o expõe além deste computador, e as solicitações atendidas. O endereço é copiado com um clique; a chave pode ser mostrada e substituída.',
      },
      Phone: {
        name: 'Telefone',
        text: 'Emparelha este computador com o aplicativo Android do Nostroma. Inicie o emparelhamento para mostrar um código QR e um código de 6 dígitos; o telefone pode então usar o modelo carregado e ler e escrever seus chats aqui. Os telefones conectados aparecem em uma lista e podem ser revogados no mesmo painel. Mantenha o emparelhamento ativo enquanto usar o telefone.',
      },
      'App guide': {
        name: 'Guia da aplicação',
        text: 'Abre este manual: uma linha para cada tela, botão e opção, com busca, seções dobráveis e Expandir tudo ou Recolher tudo. Também é onde o tour com Nono pode ser reproduzido de novo.',
      },
      About: {
        name: 'Sobre',
        text: 'Mostra o logotipo da Nostroma, quem a criou e quando, a versão do aplicativo e a verificação de atualização do aplicativo. Verificar atualizações pergunta ao GitHub qual é a última versão publicada, e um aviso com um link Baixar aparece quando há uma versão nova. A privacidade fica separada e tem três blocos curtos: o que fica neste computador, o que só sai se você escolher um modelo de API ou um túnel, e o que os registros e as ferramentas guardam. Uma linha no bloco Privacidade informa que as atualizações do mecanismo ficam em Configurações > Mecanismo.',
      },
    },
  },
  profiles: {
    title: 'Perfis',
    intro: 'Mais de uma pessoa, ou mais de uma forma de trabalhar, em uma instalação. Você os gerencia em Configurações → Perfis; a barra lateral mostra quem está trabalhando agora.',
    items: {
      'What a profile holds': {
        name: 'O que um perfil guarda',
        text: 'Os próprios chats, espaços de trabalho, configurações e modelos, na própria pasta. O trabalho de um perfil não é visível de outro, o que o torna útil para um computador compartilhado ou para separar trabalho de projetos pessoais.',
      },
      Switching: {
        name: 'Trocar de perfil',
        text: 'Escolher outro perfil vale na próxima vez que o Nostroma iniciar: o aplicativo avisa quando você escolhe, porque as janelas abertas ainda pertencem ao perfil atual.',
      },
      Password: {
        name: 'Senha',
        text: 'Um perfil pode ser protegido por senha. O host solicita a senha antes de mostrar qualquer coisa, então o bloqueio não é uma tela que a página poderia pular. Esquecê-la significa que o perfil não pode ser aberto; não há recuperação.',
      },
      Delete: {
        name: 'Excluir',
        text: 'Remover um perfil remove a pasta com tudo dentro. A confirmação nomeia o perfil e o que vai embora, e só perfis criados aqui podem ser excluídos; o padrão não pode.',
      },
    },
  },
};
