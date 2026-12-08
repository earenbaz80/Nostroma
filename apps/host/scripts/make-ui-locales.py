"""Writes src/locales/ui-<lang>.json: the interface strings of the 0.2.10 interface changes (branch f-0291-ui).
Run from apps/host:  python scripts/make-ui-locales.py
Every entry names all nine languages; the keys are ui01.. in the order of S. ui-en.json is the English source. Placeholders ({0}, {1}) must be
kept in every language. A separate file keeps this work from colliding with the other catalogs (the same reason tune-, tools-, fix- and gh- exist)."""
import json
import re
from pathlib import Path

LANGS = ["en", "zh", "ja", "de", "es", "ru", "pt", "ko", "fr"]
S = []


def add(**kw):
    assert sorted(kw) == sorted(LANGS), sorted(set(LANGS) ^ set(kw))
    S.append(kw)


# #4725 the approval stays in view
add(en="Waiting for your answer",
    zh="等待你的回答", ja="あなたの返答を待っています", de="Wartet auf deine Antwort", es="Esperando tu respuesta",
    ru="Ждёт вашего ответа", pt="Aguardando a sua resposta", ko="답변을 기다리는 중", fr="En attente de votre réponse")
add(en="Waiting for your answer below",
    zh="等待你在下方回答", ja="下で返答をお待ちしています", de="Wartet unten auf deine Antwort", es="Esperando tu respuesta abajo",
    ru="Ждёт вашего ответа ниже", pt="Aguardando a sua resposta abaixo", ko="아래에서 답변을 기다리는 중", fr="En attente de votre réponse ci-dessous")

# #4804 why Start tuning is greyed out
add(en="Nostroma is still checking this model for saved tunings. Start tuning works as soon as that is done.",
    zh="Nostroma 仍在检查此模型是否有已保存的调优。检查完成后即可开始调优。",
    ja="Nostroma がこのモデルの保存済みチューニングを確認しています。確認が終わりしだい、チューニングを開始できます。",
    de="Nostroma prüft dieses Modell noch auf gespeicherte Abstimmungen. Sobald das fertig ist, kannst du die Abstimmung starten.",
    es="Nostroma todavía está comprobando si este modelo tiene ajustes guardados. Podrás empezar el ajuste en cuanto termine.",
    ru="Nostroma ещё проверяет, есть ли у этой модели сохранённые настройки. Как только проверка закончится, можно будет запустить настройку.",
    pt="O Nostroma ainda está verificando se este modelo tem ajustes salvos. Assim que terminar, você poderá iniciar o ajuste.",
    ko="Nostroma가 이 모델의 저장된 최적화를 확인하는 중입니다. 확인이 끝나면 바로 최적화를 시작할 수 있습니다.",
    fr="Nostroma vérifie encore si ce modèle a des optimisations enregistrées. Dès que c’est fini, vous pourrez lancer l’optimisation.")
add(en="Nostroma could not read the tuning details for this model, so tuning cannot start. Close this window and open it again.",
    zh="Nostroma 无法读取此模型的调优信息，因此无法开始调优。请关闭此窗口后重新打开。",
    ja="Nostroma がこのモデルのチューニング情報を読み取れなかったため、チューニングを開始できません。このウィンドウを閉じて、もう一度開いてください。",
    de="Nostroma konnte die Abstimmungsdaten dieses Modells nicht lesen, deshalb lässt sich die Abstimmung nicht starten. Schließe dieses Fenster und öffne es erneut.",
    es="Nostroma no pudo leer los datos de ajuste de este modelo, así que el ajuste no puede empezar. Cierra esta ventana y ábrela de nuevo.",
    ru="Nostroma не смогла прочитать данные настройки этой модели, поэтому настройку нельзя запустить. Закройте это окно и откройте его снова.",
    pt="O Nostroma não conseguiu ler os dados de ajuste deste modelo, então o ajuste não pode começar. Feche esta janela e abra-a novamente.",
    ko="Nostroma가 이 모델의 최적화 정보를 읽지 못해 최적화를 시작할 수 없습니다. 이 창을 닫았다가 다시 여세요.",
    fr="Nostroma n’a pas pu lire les données d’optimisation de ce modèle, l’optimisation ne peut donc pas démarrer. Fermez cette fenêtre et rouvrez-la.")
add(en="Checking for saved tunings\u2026",
    zh="正在检查已保存的调优\u2026", ja="保存済みチューニングを確認しています\u2026", de="Gespeicherte Abstimmungen werden geprüft\u2026", es="Comprobando los ajustes guardados\u2026",
    ru="Проверяем сохранённые настройки\u2026", pt="Verificando os ajustes salvos\u2026", ko="저장된 최적화를 확인하는 중\u2026", fr="Vérification des optimisations enregistrées\u2026")

# #4802 the progress card
add(en="Still working for {0}. You don't need to do anything.",
    zh="仍在处理，已用时 {0}。你无需做任何操作。",
    ja="処理中です（{0}経過）。操作は必要ありません。",
    de="Läuft noch seit {0}. Du musst nichts tun.",
    es="Sigue trabajando desde hace {0}. No tienes que hacer nada.",
    ru="Всё ещё работает: {0}. От вас ничего не требуется.",
    pt="Ainda trabalhando há {0}. Você não precisa fazer nada.",
    ko="{0}째 작업 중입니다. 따로 할 일은 없습니다.",
    fr="Toujours en cours depuis {0}. Vous n'avez rien à faire.")
add(en="The buttons below wait until this finishes.",
    zh="下方的按钮会在此操作完成后恢复可用。",
    ja="この処理が終わるまで、下のボタンは使えません。",
    de="Die Schaltflächen unten warten, bis das fertig ist.",
    es="Los botones de abajo esperan a que esto termine.",
    ru="Кнопки ниже подождут, пока это не закончится.",
    pt="Os botões abaixo esperam até isto terminar.",
    ko="아래 버튼은 이 작업이 끝날 때까지 기다립니다.",
    fr="Les boutons ci-dessous attendent la fin de cette opération.")

# #4798 two addresses
add(en="API base URL on this computer",
    zh="此电脑上的 API 基础地址", ja="このパソコンでの API ベース URL", de="API-Basis-URL auf diesem Computer", es="URL base de la API en este equipo",
    ru="Базовый URL API на этом компьютере", pt="URL base da API neste computador", ko="이 컴퓨터의 API 기본 URL", fr="URL de base de l'API sur cet ordinateur")
add(en="Address for other devices",
    zh="其他设备使用的地址", ja="他のデバイス用のアドレス", de="Adresse für andere Geräte", es="Dirección para otros dispositivos",
    ru="Адрес для других устройств", pt="Endereço para outros dispositivos", ko="다른 기기용 주소", fr="Adresse pour les autres appareils")
add(en="Other devices use this address. It has its own port, separate from the one Nostroma's window uses, because only the model's API is shared on the network, not the app.",
    zh="其他设备使用此地址。它有自己的端口，与 Nostroma 窗口使用的端口分开，因为网络上只共享模型的 API，而不是应用本身。",
    ja="他のデバイスはこのアドレスを使います。ネットワークで共有されるのはモデルの API だけでアプリ本体ではないため、Nostroma のウィンドウが使うポートとは別のポートを使います。",
    de="Andere Geräte verwenden diese Adresse. Sie hat einen eigenen Port, getrennt von dem des Nostroma-Fensters, weil im Netzwerk nur die API des Modells freigegeben wird, nicht die App.",
    es="Los demás dispositivos usan esta dirección. Tiene su propio puerto, distinto del que usa la ventana de Nostroma, porque en la red solo se comparte la API del modelo, no la aplicación.",
    ru="Другие устройства используют этот адрес. У него свой порт, отдельный от порта окна Nostroma, потому что в сети доступен только API модели, а не само приложение.",
    pt="Os outros dispositivos usam este endereço. Ele tem a própria porta, separada da que a janela do Nostroma usa, porque só a API do modelo é compartilhada na rede, não o aplicativo.",
    ko="다른 기기는 이 주소를 사용합니다. 네트워크에는 앱이 아니라 모델의 API만 공유되므로, Nostroma 창이 쓰는 포트와는 별도의 포트를 씁니다.",
    fr="Les autres appareils utilisent cette adresse. Elle a son propre port, distinct de celui de la fenêtre de Nostroma, car seule l'API du modèle est partagée sur le réseau, pas l'application.")

# #3723 Context memory and the out-of-graphics-memory reason
add(en="INT8 is the standard: good quality and a medium amount of memory.",
    zh="INT8 是标准选项：质量好，内存占用适中。",
    ja="INT8 は標準の設定です。品質が良く、メモリ使用量は中程度です。",
    de="INT8 ist der Standard: gute Qualität und mittlerer Speicherbedarf.",
    es="INT8 es el estándar: buena calidad y un uso de memoria medio.",
    ru="INT8 — стандартный вариант: хорошее качество и средний расход памяти.",
    pt="INT8 é o padrão: boa qualidade e uso médio de memória.",
    ko="INT8은 표준 설정입니다. 품질이 좋고 메모리 사용량은 보통입니다.",
    fr="INT8 est le réglage standard : bonne qualité et une consommation de mémoire moyenne.")
add(en="Q4 uses about half the memory of INT8, but is less precise on very long documents.",
    zh="Q4 占用的内存约为 INT8 的一半，但在很长的文档上精度较低。",
    ja="Q4 は INT8 の約半分のメモリで済みますが、非常に長い文書では精度が少し下がります。",
    de="Q4 braucht etwa halb so viel Speicher wie INT8, ist aber bei sehr langen Dokumenten weniger genau.",
    es="Q4 usa aproximadamente la mitad de memoria que INT8, pero es menos preciso con documentos muy largos.",
    ru="Q4 занимает примерно вдвое меньше памяти, чем INT8, но менее точен на очень длинных документах.",
    pt="Q4 usa cerca de metade da memória do INT8, mas é menos preciso em documentos muito longos.",
    ko="Q4는 INT8의 약 절반 메모리를 쓰지만, 아주 긴 문서에서는 정밀도가 떨어집니다.",
    fr="Q4 utilise environ moitié moins de mémoire que INT8, mais il est moins précis sur de très longs documents.")
add(en="K8 / V4 uses about a quarter less memory than INT8 and is more precise than Q4. Prompts are 2 to 5% slower.",
    zh="K8 / V4 比 INT8 约少占用四分之一的内存，精度高于 Q4。处理提示词会慢 2% 到 5%。",
    ja="K8 / V4 は INT8 より約4分の1少ないメモリで済み、Q4 より精度が高い設定です。プロンプトの処理は 2〜5% 遅くなります。",
    de="K8 / V4 braucht etwa ein Viertel weniger Speicher als INT8 und ist genauer als Q4. Prompts sind 2 bis 5 % langsamer.",
    es="K8 / V4 usa aproximadamente una cuarta parte menos de memoria que INT8 y es más preciso que Q4. Los prompts son entre un 2 y un 5 % más lentos.",
    ru="K8 / V4 занимает примерно на четверть меньше памяти, чем INT8, и точнее, чем Q4. Запросы обрабатываются на 2–5 % медленнее.",
    pt="K8 / V4 usa cerca de um quarto a menos de memória que o INT8 e é mais preciso que o Q4. Os prompts ficam de 2 a 5 % mais lentos.",
    ko="K8 / V4는 INT8보다 메모리를 약 4분의 1 적게 쓰고 Q4보다 정밀합니다. 프롬프트 처리는 2~5% 느려집니다.",
    fr="K8 / V4 utilise environ un quart de mémoire en moins que INT8 et est plus précis que Q4. Les prompts sont 2 à 5 % plus lents.")
add(en="The model did not fit in your graphics card’s memory.",
    zh="模型放不进你的显卡显存。",
    ja="モデルがグラフィックスカードのメモリに収まりませんでした。",
    de="Das Modell hat nicht in den Speicher deiner Grafikkarte gepasst.",
    es="El modelo no cabía en la memoria de tu tarjeta gráfica.",
    ru="Модель не поместилась в память вашей видеокарты.",
    pt="O modelo não coube na memória da sua placa de vídeo.",
    ko="모델이 그래픽 카드 메모리에 들어가지 않았습니다.",
    fr="Le modèle ne tenait pas dans la mémoire de votre carte graphique.")
add(en="Lower the conversation context, or set Context memory to Q4 in Expert settings, then try again.",
    zh="请调低对话上下文，或在专家设置中把“上下文内存”设为 Q4，然后重试。",
    ja="会話のコンテキストを小さくするか、上級設定で「コンテキストメモリー」を Q4 にして、もう一度お試しください。",
    de="Verkleinere den Gesprächskontext oder stelle in den Experteneinstellungen „Kontextspeicher“ auf Q4 und versuche es erneut.",
    es="Reduce el contexto de la conversación o pon «Memoria de contexto» en Q4 en Ajustes expertos, y vuelve a intentarlo.",
    ru="Уменьшите контекст разговора или установите «Память контекста» в Q4 в разделе «Экспертные настройки» и повторите попытку.",
    pt="Reduza o contexto da conversa ou defina «Memória de contexto» como Q4 em Configurações avançadas e tente de novo.",
    ko="대화 컨텍스트를 줄이거나 전문가 설정에서 ‘컨텍스트 메모리’를 Q4로 바꾼 뒤 다시 시도하세요.",
    fr="Réduisez le contexte de la conversation, ou réglez « Mémoire de contexte » sur Q4 dans Réglages experts, puis réessayez.")

# #4749 a message for a helper
add(en="Message this helper",
    zh="给这个助手发消息", ja="このヘルパーにメッセージを送る", de="Diesem Helfer schreiben", es="Escribir a este ayudante",
    ru="Написать этому помощнику", pt="Enviar mensagem a este ajudante", ko="이 도우미에게 메시지 보내기", fr="Écrire à cet assistant")
add(en="Message to {0}",
    zh="发给 {0} 的消息", ja="{0} へのメッセージ", de="Nachricht an {0}", es="Mensaje para {0}",
    ru="Сообщение для {0}", pt="Mensagem para {0}", ko="{0}에게 보낼 메시지", fr="Message pour {0}")
add(en="Write to {0}\u2026",
    zh="写给 {0}\u2026", ja="{0} に書く\u2026", de="An {0} schreiben\u2026", es="Escribe a {0}\u2026",
    ru="Напишите {0}\u2026", pt="Escreva para {0}\u2026", ko="{0}에게 쓰기\u2026", fr="Écrire à {0}\u2026")
add(en="Sent to {0}.",
    zh="已发给 {0}。", ja="{0} に送りました。", de="An {0} gesendet.", es="Enviado a {0}.",
    ru="Отправлено: {0}.", pt="Enviado para {0}.", ko="{0}에게 보냈습니다.", fr="Envoyé à {0}.")

# #4783 a message while an answer is being written
add(en="While an answer is being written",
    zh="回答生成期间", ja="回答の作成中", de="Während eine Antwort geschrieben wird", es="Mientras se escribe una respuesta",
    ru="Пока пишется ответ", pt="Enquanto uma resposta é escrita", ko="답변을 작성하는 동안", fr="Pendant qu'une réponse s'écrit")
add(en="What Enter does when you send a message while the assistant is still answering.",
    zh="助手仍在回答时，你发送消息后按回车会发生什么。", ja="アシスタントがまだ回答している間にメッセージを送ったとき、Enter で何が起こるかを選びます。",
    de="Was die Eingabetaste bewirkt, wenn du eine Nachricht sendest, während der Assistent noch antwortet.",
    es="Qué hace Intro cuando envías un mensaje mientras el asistente todavía está respondiendo.",
    ru="Что делает Enter, когда вы отправляете сообщение, пока ассистент ещё отвечает.",
    pt="O que o Enter faz quando você envia uma mensagem enquanto o assistente ainda está respondendo.",
    ko="어시스턴트가 아직 답하는 중에 메시지를 보낼 때 Enter가 하는 일입니다.",
    fr="Ce que fait Entrée quand vous envoyez un message pendant que l'assistant répond encore.")
add(en="Wait for the answer",
    zh="等回答完成", ja="回答が終わるまで待つ", de="Auf die Antwort warten", es="Esperar la respuesta",
    ru="Дождаться ответа", pt="Esperar a resposta", ko="답변이 끝날 때까지 기다리기", fr="Attendre la réponse")
add(en="Send after the answer",
    zh="回答完成后再发送", ja="回答が終わってから送る", de="Nach der Antwort senden", es="Enviar después de la respuesta",
    ru="Отправить после ответа", pt="Enviar depois da resposta", ko="답변이 끝난 뒤 보내기", fr="Envoyer après la réponse")
add(en="Interrupt the answer",
    zh="打断回答", ja="回答を中断する", de="Die Antwort unterbrechen", es="Interrumpir la respuesta",
    ru="Прервать ответ", pt="Interromper a resposta", ko="답변 중단하기", fr="Interrompre la réponse")
add(en="Enter sends it when the answer is done.",
    zh="回答完成后，按回车即可发送。", ja="回答が終わったら Enter で送信されます。", de="Die Eingabetaste sendet sie, sobald die Antwort fertig ist.",
    es="Intro lo envía cuando termina la respuesta.", ru="Enter отправит сообщение, когда ответ закончится.",
    pt="O Enter envia quando a resposta terminar.", ko="답변이 끝나면 Enter로 보냅니다.", fr="Entrée l'envoie quand la réponse est terminée.")
add(en="Enter stops the answer here and sends it now.",
    zh="按回车会在此处停止回答并立即发送。", ja="Enter で回答をここで止めて、すぐに送信します。", de="Die Eingabetaste stoppt die Antwort hier und sendet die Nachricht sofort.",
    es="Intro detiene la respuesta aquí y lo envía ahora.", ru="Enter остановит ответ здесь и сразу отправит сообщение.",
    pt="O Enter para a resposta aqui e envia agora.", ko="Enter를 누르면 여기서 답변을 멈추고 바로 보냅니다.", fr="Entrée arrête la réponse ici et l'envoie tout de suite.")
add(en="Waiting to send",
    zh="等待发送", ja="送信待ち", de="Wartet auf das Senden", es="Esperando para enviar",
    ru="Ждёт отправки", pt="Aguardando envio", ko="보내기 대기 중", fr="En attente d'envoi")
add(en="Take back",
    zh="撤回", ja="取り消す", de="Zurücknehmen", es="Retirar",
    ru="Забрать обратно", pt="Desfazer", ko="되돌리기", fr="Reprendre")

# #4785 quoting
add(en="Quote",
    zh="引用", ja="引用", de="Zitieren", es="Citar",
    ru="Цитировать", pt="Citar", ko="인용", fr="Citer")
add(en="Quoting the assistant",
    zh="引用助手的话", ja="アシスタントの発言を引用", de="Zitat des Assistenten", es="Citando al asistente",
    ru="Цитата ассистента", pt="Citando o assistente", ko="어시스턴트의 말을 인용", fr="Citation de l'assistant")
add(en="Quoting you",
    zh="引用你的话", ja="あなたの発言を引用", de="Zitat von dir", es="Citándote a ti",
    ru="Ваша цитата", pt="Citando você", ko="내 말을 인용", fr="Citation de vous")
add(en="Remove this quote",
    zh="移除这条引用", ja="この引用を外す", de="Dieses Zitat entfernen", es="Quitar esta cita",
    ru="Убрать эту цитату", pt="Remover esta citação", ko="이 인용 제거", fr="Retirer cette citation")
add(en="Go to the quoted message",
    zh="跳到被引用的消息", ja="引用元のメッセージへ移動", de="Zur zitierten Nachricht springen", es="Ir al mensaje citado",
    ru="Перейти к цитируемому сообщению", pt="Ir para a mensagem citada", ko="인용한 메시지로 이동", fr="Aller au message cité")
add(en="Quoted",
    zh="引用", ja="引用", de="Zitiert", es="Citado",
    ru="Цитата", pt="Citado", ko="인용됨", fr="Cité")
add(en="Show or hide the rest of the quote",
    zh="显示或隐藏引用的其余部分", ja="引用の続きを表示または非表示", de="Rest des Zitats ein- oder ausblenden", es="Mostrar u ocultar el resto de la cita",
    ru="Показать или скрыть остальную часть цитаты", pt="Mostrar ou ocultar o resto da citação", ko="인용의 나머지 부분 보기 또는 숨기기", fr="Afficher ou masquer la suite de la citation")

# #4244 the agent's own questions
add(en="Skip",
    zh="跳过", ja="スキップ", de="Überspringen", es="Omitir",
    ru="Пропустить", pt="Pular", ko="건너뛰기", fr="Passer")
add(en="The assistant has a question for you",
    zh="助手有一个问题要问你", ja="アシスタントからの質問があります", de="Der Assistent hat eine Frage an dich", es="El asistente tiene una pregunta para ti",
    ru="У ассистента есть вопрос к вам", pt="O assistente tem uma pergunta para você", ko="어시스턴트가 질문이 있습니다", fr="L'assistant a une question pour vous")
add(en="Type your own answer",
    zh="输入你自己的回答", ja="自分の答えを入力", de="Eigene Antwort eingeben", es="Escribe tu propia respuesta",
    ru="Введите свой ответ", pt="Digite a sua própria resposta", ko="직접 답변 입력", fr="Saisissez votre propre réponse")
add(en="Send answer",
    zh="发送回答", ja="回答を送る", de="Antwort senden", es="Enviar respuesta",
    ru="Отправить ответ", pt="Enviar resposta", ko="답변 보내기", fr="Envoyer la réponse")
add(en="Questions for you",
    zh="向你提问", ja="あなたへの質問", de="Fragen an dich", es="Preguntas para ti",
    ru="Вопросы к вам", pt="Perguntas para você", ko="내게 하는 질문", fr="Questions pour vous")
add(en="Lets the assistant stop and ask you a question, with answers to pick from, when it needs your decision.",
    zh="当助手需要你做决定时，可以暂停并向你提问，并给出可选的答案。", ja="アシスタントがあなたの判断を必要とするとき、選択肢つきで質問できるようにします。",
    de="Der Assistent kann anhalten und dir eine Frage mit Antworten zur Auswahl stellen, wenn er deine Entscheidung braucht.",
    es="Permite que el asistente se detenga y te haga una pregunta, con respuestas para elegir, cuando necesita tu decisión.",
    ru="Позволяет ассистенту остановиться и задать вам вопрос с вариантами ответа, когда ему нужно ваше решение.",
    pt="Permite que o assistente pare e faça uma pergunta, com respostas para escolher, quando precisa da sua decisão.",
    ko="어시스턴트가 결정이 필요할 때 멈추고 고를 수 있는 답과 함께 질문할 수 있게 합니다.",
    fr="Permet à l'assistant de s'arrêter et de vous poser une question, avec des réponses à choisir, quand il a besoin de votre décision.")

# The stages of a model load (the host's engine log and Control's runtime phases)
add(en="Reading the model's weights…",
    zh="正在读取模型权重…", ja="モデルの重みを読み込んでいます…", de="Die Gewichte des Modells werden gelesen…",
    es="Leyendo los pesos del modelo…", ru="Чтение весов модели…", pt="Lendo os pesos do modelo…",
    ko="모델 가중치를 읽는 중…", fr="Lecture des poids du modèle…")
add(en="Reading the experts into memory…",
    zh="正在将专家读入内存…", ja="エキスパートをメモリに読み込んでいます…", de="Die Experten werden in den Arbeitsspeicher gelesen…",
    es="Leyendo los expertos en la memoria…", ru="Чтение экспертов в память…", pt="Lendo os especialistas na memória…",
    ko="전문가를 메모리로 읽는 중…", fr="Lecture des experts en mémoire…")
add(en="Filling the GPU's expert cache…",
    zh="正在填充 GPU 的专家缓存…", ja="GPU のエキスパートキャッシュを埋めています…", de="Der Experten-Cache der GPU wird gefüllt…",
    es="Llenando la caché de expertos de la GPU…", ru="Заполнение кэша экспертов GPU…", pt="Preenchendo o cache de especialistas da GPU…",
    ko="GPU 전문가 캐시를 채우는 중…", fr="Remplissage du cache d’experts du GPU…")
add(en="Waiting for the server…",
    zh="正在等待服务器…", ja="サーバーを待っています…", de="Warten auf den Server…",
    es="Esperando al servidor…", ru="Ожидание сервера…", pt="Aguardando o servidor…",
    ko="서버를 기다리는 중…", fr="En attente du serveur…")
add(en="The speed test did not finish.",
    zh="速度测试未完成。", ja="速度テストは完了しませんでした。", de="Der Geschwindigkeitstest wurde nicht abgeschlossen.",
    es="La prueba de velocidad no terminó.", ru="Тест скорости не завершился.", pt="O teste de velocidade não terminou.",
    ko="속도 테스트가 완료되지 않았습니다.", fr="Le test de vitesse ne s’est pas terminé.")
add(en="Estimating time…",
    zh="正在估算时间…", ja="所要時間を見積もっています…", de="Zeit wird geschätzt…",
    es="Estimando el tiempo…", ru="Оцениваем время…", pt="Estimando o tempo…",
    ko="시간을 예상하는 중…", fr="Estimation du temps…")

here = Path(__file__).resolve().parent.parent / "src" / "locales"
NBSP = " "


def french(text):
    text = re.sub(r"(?<=[A-Za-zÀ-ſ])'(?=[A-Za-zÀ-ſ{])", "’", text)
    text = re.sub(r"(?<=\S) ([:;?!])", NBSP + r"\1", text)
    text = re.sub(r"(?<=[\d}]) %", NBSP + "%", text)
    return text


# Profiles: several people in one install, each with its own folder and an optional password
add(en="Profiles",
    zh="用户", ja="プロフィール", de="Profile", es="Perfiles",
    ru="Профили", pt="Perfis", ko="프로필", fr="Profils")
add(en="Password",
    zh="密码", ja="パスワード", de="Passwort", es="Contraseña",
    ru="Пароль", pt="Senha", ko="비밀번호", fr="Mot de passe")
add(en="This profile is locked",
    zh="这个用户已锁定", ja="このプロフィールはロックされています", de="Dieses Profil ist gesperrt", es="Este perfil está bloqueado",
    ru="Этот профиль заблокирован", pt="Este perfil está bloqueado", ko="이 프로필은 잠겨 있습니다", fr="Ce profil est verrouillé")
add(en="Enter the password for {0} to open its chats, spaces and settings.",
    zh="输入 {0} 的密码，打开其聊天、空间和设置。",
    ja="{0} のパスワードを入力すると、このプロフィールのチャット、スペース、設定が開きます。",
    de="Gib das Passwort für {0} ein, um die Chats, Bereiche und Einstellungen dieses Profils zu öffnen.",
    es="Escribe la contraseña de {0} para abrir sus chats, espacios y ajustes.",
    ru="Введите пароль для {0}, чтобы открыть его чаты, пространства и настройки.",
    pt="Digite a senha de {0} para abrir seus chats, espaços e ajustes.",
    ko="{0}의 비밀번호를 입력하면 이 프로필의 채팅, 공간, 설정이 열립니다.",
    fr="Saisissez le mot de passe de {0} pour ouvrir ses conversations, ses espaces et ses réglages.")
add(en="Opening your profile…",
    zh="正在打开你的用户…", ja="プロフィールを開いています…", de="Dein Profil wird geöffnet…", es="Abriendo tu perfil…",
    ru="Открываем ваш профиль…", pt="Abrindo o seu perfil…", ko="프로필을 여는 중…", fr="Ouverture de votre profil…")
add(en="Opening…",
    zh="正在打开…", ja="開いています…", de="Wird geöffnet…", es="Abriendo…",
    ru="Открываем…", pt="Abrindo…", ko="여는 중…", fr="Ouverture…")
add(en="Each profile keeps its own chats, spaces, models and settings. The lock stops someone at this keyboard, not someone who opens the folder.",
    zh="每个用户都有自己的聊天、空间、模型和设置。锁定只能阻止坐在这个键盘前的人，无法阻止直接打开文件夹的人。",
    ja="プロフィールごとにチャット、スペース、モデル、設定が分かれます。ロックはこのキーボードの前の人を止めるだけで、フォルダーを直接開く人までは止められません。",
    de="Jedes Profil hat seine eigenen Chats, Bereiche, Modelle und Einstellungen. Die Sperre hält jemanden an dieser Tastatur auf, nicht jemanden, der den Ordner öffnet.",
    es="Cada perfil tiene sus propios chats, espacios, modelos y ajustes. El bloqueo detiene a quien está en este teclado, no a quien abre la carpeta.",
    ru="У каждого профиля свои чаты, пространства, модели и настройки. Замок останавливает человека за этой клавиатурой, но не того, кто открывает папку.",
    pt="Cada perfil tem seus próprios chats, espaços, modelos e ajustes. O bloqueio impede quem está neste teclado, não quem abre a pasta.",
    ko="프로필마다 채팅, 공간, 모델, 설정이 따로 있습니다. 잠금은 이 키보드 앞에 있는 사람을 막을 뿐, 폴더를 직접 여는 사람까지 막지는 못합니다.",
    fr="Chaque profil a ses propres conversations, espaces, modèles et réglages. Le verrou arrête la personne devant ce clavier, pas celle qui ouvre le dossier.")
add(en="Working now",
    zh="正在使用", ja="使用中", de="Wird jetzt verwendet", es="En uso",
    ru="Используется сейчас", pt="Em uso agora", ko="사용 중", fr="Utilisé maintenant")
add(en="Start as this one",
    zh="以此用户开始", ja="このプロフィールで開始", de="Mit diesem Profil starten", es="Empezar con este perfil",
    ru="Начать с этим профилем", pt="Começar com este perfil", ko="이 프로필로 시작", fr="Démarrer avec ce profil")
add(en="{0} was added.",
    zh="已添加 {0}。", ja="{0} を追加しました。", de="{0} wurde hinzugefügt.", es="Se agregó {0}.",
    ru="Профиль {0} добавлен.", pt="{0} foi adicionado.", ko="{0}을(를) 추가했습니다.", fr="{0} a été ajouté.")
add(en="Nostroma will start as {0} the next time it opens. Close it and open it again.",
    zh="Nostroma 下次打开时会以 {0} 启动。请关闭后重新打开。",
    ja="Nostroma は次に開くときに {0} として起動します。閉じてからもう一度開いてください。",
    de="Nostroma startet beim nächsten Öffnen als {0}. Schließe es und öffne es erneut.",
    es="Nostroma se iniciará como {0} la próxima vez que se abra. Ciérralo y ábrelo de nuevo.",
    ru="Nostroma запустится как {0} при следующем открытии. Закройте её и откройте снова.",
    pt="O Nostroma vai iniciar como {0} na próxima vez que abrir. Feche e abra de novo.",
    ko="Nostroma는 다음에 열 때 {0}(으)로 시작합니다. 닫았다가 다시 여세요.",
    fr="Nostroma démarrera en tant que {0} à la prochaine ouverture. Fermez-la et rouvrez-la.")
add(en="Leave it empty to open with a click; six characters or more asks for it at every start.",
    zh="留空则点一下即可打开；六个字符或更多时，每次启动都会询问。",
    ja="空のままならクリックだけで開きます。6文字以上にすると、起動のたびに尋ねます。",
    de="Leer lassen: dann genügt ein Klick. Ab sechs Zeichen fragt jedes Starten danach.",
    es="Déjala vacía y el perfil se abre con un clic; con seis caracteres o más, la pide en cada inicio.",
    ru="Оставьте пустым — профиль открывается одним щелчком; от шести символов пароль спрашивается при каждом запуске.",
    pt="Deixe em branco para abrir com um clique; com seis caracteres ou mais, ela é pedida a cada início.",
    ko="비워 두면 클릭 한 번으로 열립니다. 여섯 자 이상이면 시작할 때마다 물어봅니다.",
    fr="Laissez-la vide pour ouvrir d'un clic ; à partir de six caractères, elle est demandée à chaque démarrage.")
add(en="Add this profile",
    zh="添加此用户", ja="このプロフィールを追加", de="Dieses Profil hinzufügen", es="Agregar este perfil",
    ru="Добавить этот профиль", pt="Adicionar este perfil", ko="이 프로필 추가", fr="Ajouter ce profil")


add(en="Filter providers",
    zh="筛选提供方", ja="プロバイダーを絞り込む", de="Anbieter filtern", es="Filtrar proveedores",
    ru="Фильтр провайдеров", pt="Filtrar provedores", ko="공급자 필터", fr="Filtrer les fournisseurs")


add(en="Community", zh="社区", ja="コミュニティ", de="Gemeinschaft", es="Comunidad",
    ru="Сообщество", pt="Comunidade", ko="커뮤니티", fr="Communauté")
add(en="Community skills", zh="社区技能", ja="コミュニティのスキル", de="Community-Skills", es="Skills de la comunidad",
    ru="Навыки сообщества", pt="Skills da comunidade", ko="커뮤니티 스킬", fr="Skills de la communauté")
add(en="Copies a folder from GitHub into your skills folder. A skill is instructions the model reads; nothing here runs by itself.",
    zh="从 GitHub 复制一个文件夹到你的技能文件夹。技能是模型阅读的说明；这里不会自行运行任何东西。",
    ja="GitHub からフォルダーをスキルのフォルダーにコピーします。スキルはモデルが読む指示です。ここで何かが自動で実行されることはありません。",
    de="Kopiert einen Ordner von GitHub in deinen Skill-Ordner. Ein Skill sind Anweisungen, die das Modell liest; hier läuft nichts von selbst.",
    es="Copia una carpeta de GitHub a tu carpeta de skills. Una skill son instrucciones que el modelo lee; aquí nada se ejecuta solo.",
    ru="Копирует папку с GitHub в папку навыков. Навык — это инструкции, которые читает модель; ничего здесь само не запускается.",
    pt="Copia uma pasta do GitHub para a sua pasta de skills. Uma skill são instruções que o modelo lê; nada aqui é executado sozinho.",
    ko="GitHub에서 폴더를 스킬 폴더로 복사합니다. 스킬은 모델이 읽는 지시문이며, 여기서 무엇도 저절로 실행되지 않습니다.",
    fr="Copie un dossier de GitHub dans votre dossier de skills. Une skill est un texte d'instructions que le modèle lit ; rien ici ne s'exécute tout seul.")
add(en="Search community skills", zh="搜索社区技能", ja="コミュニティのスキルを検索", de="Community-Skills durchsuchen", es="Buscar skills de la comunidad",
    ru="Поиск навыков сообщества", pt="Buscar skills da comunidade", ko="커뮤니티 스킬 검색", fr="Rechercher des skills de la communauté")
add(en="Search GitHub", zh="搜索 GitHub", ja="GitHub を検索", de="GitHub durchsuchen", es="Buscar en GitHub",
    ru="Поиск на GitHub", pt="Buscar no GitHub", ko="GitHub 검색", fr="Chercher sur GitHub")
add(en="Searching GitHub…", zh="正在搜索 GitHub…", ja="GitHub を検索中…", de="GitHub wird durchsucht…", es="Buscando en GitHub…",
    ru="Ищу на GitHub…", pt="Buscando no GitHub…", ko="GitHub 검색 중…", fr="Recherche sur GitHub…")
add(en="From GitHub", zh="来自 GitHub", ja="GitHub から", de="Von GitHub", es="Desde GitHub",
    ru="С GitHub", pt="Do GitHub", ko="GitHub에서", fr="Depuis GitHub")
add(en="Installs every folder in the repository that holds a SKILL.md, newest files as they are today.",
    zh="安装仓库中每个含 SKILL.md 的文件夹，文件按今天的最新内容获取。",
    ja="リポジトリ内の SKILL.md を含むフォルダーをすべてインストールします。ファイルは今日の最新の内容です。",
    de="Installiert jeden Ordner des Repositorys mit einer SKILL.md, mit den Dateien von heute.",
    es="Instala cada carpeta del repositorio que tenga un SKILL.md, con los archivos tal como están hoy.",
    ru="Устанавливает каждую папку репозитория с SKILL.md — файлы в том виде, в каком они сегодня.",
    pt="Instala cada pasta do repositório que tenha um SKILL.md, com os arquivos como estão hoje.",
    ko="저장소에서 SKILL.md가 있는 모든 폴더를 오늘 기준 파일로 설치합니다.",
    fr="Installe chaque dossier du dépôt qui contient un SKILL.md, avec les fichiers tels qu'ils sont aujourd'hui.")
add(en="No description.", zh="没有描述。", ja="説明はありません。", de="Keine Beschreibung.", es="Sin descripción.",
    ru="Без описания.", pt="Sem descrição.", ko="설명 없음.", fr="Pas de description.")
add(en="No repository matched.", zh="没有匹配的仓库。", ja="一致するリポジトリはありません。", de="Kein Repository passt.", es="Ningún repositorio coincide.",
    ru="Ни один репозиторий не подошёл.", pt="Nenhum repositório corresponde.", ko="일치하는 저장소가 없습니다.", fr="Aucun dépôt ne correspond.")
add(en="No skill matched.", zh="没有匹配的技能。", ja="一致するスキルはありません。", de="Kein Skill passt.", es="Ninguna skill coincide.",
    ru="Ни один навык не подошёл.", pt="Nenhuma skill corresponde.", ko="일치하는 스킬이 없습니다.", fr="Aucune skill ne correspond.")
add(en="Install", zh="安装", ja="インストール", de="Installieren", es="Instalar",
    ru="Установить", pt="Instalar", ko="설치", fr="Installer")
add(en="Installing…", zh="正在安装…", ja="インストール中…", de="Wird installiert…", es="Instalando…",
    ru="Устанавливаю…", pt="Instalando…", ko="설치 중…", fr="Installation…")
add(en="Plugin", zh="插件", ja="プラグイン", de="Erweiterung", es="Complemento",
    ru="Плагин", pt="Complemento", ko="플러그인", fr="Extension")
add(en="Plugins", zh="插件", ja="プラグイン", de="Erweiterungen", es="Complementos",
    ru="Плагины", pt="Complementos", ko="플러그인", fr="Extensions")
add(en="Skill installed", zh="技能已安装", ja="スキルをインストールしました", de="Skill installiert", es="Skill instalada",
    ru="Навык установлен", pt="Skill instalada", ko="스킬 설치됨", fr="Skill installée")
add(en="{0} is in the Skills list.", zh="{0} 已在技能列表中。", ja="{0} がスキル一覧にあります。", de="{0} steht jetzt in der Skill-Liste.", es="{0} está en la lista de skills.",
    ru="{0} теперь в списке навыков.", pt="{0} está na lista de skills.", ko="{0}이(가) 스킬 목록에 있습니다.", fr="{0} est dans la liste des skills.")
add(en="Checked list from", zh="清单来自", ja="確認済みリスト:", de="Geprüfte Liste von", es="Lista revisada de",
    ru="Проверенный список:", pt="Lista revisada de", ko="검증된 목록:", fr="Liste vérifiée :")


# Renaming a profile, changing its password and deleting it (Edit, Save name, Delete and Keep it already have ids)
add(en="Current password",
    zh="当前密码", ja="現在のパスワード", de="Aktuelles Passwort", es="Contraseña actual",
    ru="Текущий пароль", pt="Senha atual", ko="현재 비밀번호", fr="Mot de passe actuel")
add(en="Save password",
    zh="保存密码", ja="パスワードを保存", de="Passwort speichern", es="Guardar contraseña",
    ru="Сохранить пароль", pt="Salvar senha", ko="비밀번호 저장", fr="Enregistrer le mot de passe")
add(en="Leave it empty to remove the password.",
    zh="留空即可移除密码。", ja="空にするとパスワードがなくなります。", de="Leer lassen, um das Passwort zu entfernen.",
    es="Déjala vacía para quitar la contraseña.", ru="Оставьте пустым, чтобы снять пароль.",
    pt="Deixe em branco para remover a senha.", ko="비워 두면 비밀번호가 없어집니다.", fr="Laissez vide pour retirer le mot de passe.")
add(en="Delete this profile",
    zh="删除此用户", ja="このプロフィールを削除", de="Dieses Profil löschen", es="Eliminar este perfil",
    ru="Удалить этот профиль", pt="Excluir este perfil", ko="이 프로필 삭제", fr="Supprimer ce profil")
add(en="Delete {0} and its folder?",
    zh="删除 {0} 及其文件夹？", ja="{0} とそのフォルダーを削除しますか？", de="{0} und seinen Ordner löschen?",
    es="¿Eliminar {0} y su carpeta?", ru="Удалить {0} и её папку?", pt="Excluir {0} e a sua pasta?",
    ko="{0} 및 해당 폴더를 삭제할까요?", fr="Supprimer {0} et son dossier ?")
add(en="{0} was renamed.",
    zh="{0} 已重命名。", ja="{0} の名前を変更しました。", de="{0} wurde umbenannt.", es="{0} se renombró.",
    ru="{0}: имя изменено.", pt="{0} foi renomeado.", ko="{0}의 이름을 바꿨습니다.", fr="{0} a été renommé.")
add(en="The password was changed.",
    zh="密码已更改。", ja="パスワードを変更しました。", de="Das Passwort wurde geändert.", es="La contraseña se cambió.",
    ru="Пароль изменён.", pt="A senha foi alterada.", ko="비밀번호를 변경했습니다.", fr="Le mot de passe a été modifié.")
add(en="The password was removed.",
    zh="密码已移除。", ja="パスワードを削除しました。", de="Das Passwort wurde entfernt.", es="La contraseña se quitó.",
    ru="Пароль снят.", pt="A senha foi removida.", ko="비밀번호를 없앴습니다.", fr="Le mot de passe a été retiré.")
add(en="{0} was deleted.",
    zh="{0} 已删除。", ja="{0} を削除しました。", de="{0} wurde gelöscht.", es="{0} se eliminó.",
    ru="{0} удалён.", pt="{0} foi excluído.", ko="{0}를 삭제했습니다.", fr="{0} a été supprimé.")


# Choosing a profile can start the host again without closing the app
add(en="Restart now",
    zh="立即重启", ja="今すぐ再起動", de="Jetzt neu starten", es="Reiniciar ahora",
    ru="Перезапустить сейчас", pt="Reiniciar agora", ko="지금 다시 시작", fr="Redémarrer maintenant")
add(en="Starting as {0}…",
    zh="正在以 {0} 启动…", ja="{0} で起動しています…", de="Startet als {0}…", es="Iniciando como {0}…",
    ru="Запуск как {0}…", pt="Iniciando como {0}…", ko="{0}(으)로 시작하는 중…", fr="Démarrage en tant que {0}…")
add(en="The host did not come back. Close Nostroma and open it again.",
    zh="宿主没有重新启动。请关闭 Nostroma 后再打开。", ja="ホストが戻ってきませんでした。Nostroma を閉じて、もう一度開いてください。",
    de="Der Host ist nicht zurückgekommen. Schließe Nostroma und öffne es erneut.", es="El host no volvió. Cierra Nostroma y ábrelo de nuevo.",
    ru="Хост не вернулся. Закройте Nostroma и откройте снова.", pt="O host não voltou. Feche o Nostroma e abra-o novamente.",
    ko="호스트가 돌아오지 않았습니다. Nostroma를 닫았다가 다시 여세요.", fr="L'hôte n'est pas revenu. Fermez Nostroma et rouvrez-le.")


add(en="Nostroma will start as {0}.",
    zh="Nostroma 将以 {0} 启动。", ja="Nostroma は {0} として起動します。", de="Nostroma startet als {0}.", es="Nostroma se iniciará como {0}.",
    ru="Nostroma запустится как {0}.", pt="O Nostroma iniciará como {0}.", ko="Nostroma가 {0}(으)로 시작합니다.", fr="Nostroma démarrera en tant que {0}.")




# The words the host sends to the Profiles panel, so a reader of any language gets them translated:
# the server writes them (server/profiles.mjs, server/index.mjs) and the panel looks them up with knownTranslation().
add(en='That password does not open that profile.',
    zh='该密码打不开这个用户。', ja='そのパスワードではこのプロフィールを開けません。', de='Dieses Passwort öffnet dieses Profil nicht.', es='Esa contraseña no abre ese perfil.',
    ru='Этот пароль не открывает этот профиль.', pt='Essa senha não abre esse perfil.', ko='그 비밀번호로는 이 프로필을 열 수 없습니다.', fr='Ce mot de passe n’ouvre pas ce profil.')
add(en='Another profile already has that name.',
    zh='另一个用户已经用了这个名字。', ja='その名前は別のプロフィールが使っています。', de='Ein anderes Profil hat diesen Namen schon.', es='Otro perfil ya tiene ese nombre.',
    ru='У другого профиля уже есть это имя.', pt='Outro perfil já tem esse nome.', ko='다른 프로필이 이미 그 이름을 쓰고 있습니다.', fr='Un autre profil porte déjà ce nom.')
add(en='Give the profile a name.',
    zh='给这个用户起个名字。', ja='プロフィールに名前を付けてください。', de='Gib dem Profil einen Namen.', es='Ponle un nombre al perfil.',
    ru='Дайте профилю имя.', pt='Dê um nome ao perfil.', ko='프로필에 이름을 지정하세요.', fr='Donnez un nom au profil.')
add(en='Keep the name under {0} characters.',
    zh='名字最多 {0} 个字符。', ja='名前は{0}文字までです。', de='Der Name darf höchstens {0} Zeichen haben.', es='El nombre no puede pasar de {0} caracteres.',
    ru='Имя не длиннее {0} символов.', pt='O nome não pode passar de {0} caracteres.', ko='이름은 {0}자까지입니다.', fr='Le nom ne doit pas dépasser {0} caractères.')
add(en='Use at least {0} characters, or leave the password empty.',
    zh='密码至少 {0} 个字符，或者留空。', ja='パスワードは{0}文字以上にするか、空のままにしてください。', de='Nimm mindestens {0} Zeichen, oder lass das Passwort leer.', es='Usa al menos {0} caracteres, o deja la contraseña vacía.',
    ru='Нужно не меньше {0} символов или пустой пароль.', pt='Use pelo menos {0} caracteres, ou deixe a senha vazia.', ko='비밀번호는 {0}자 이상으로 하거나 비워 두세요.', fr='Utilisez au moins {0} caractères, ou laissez le mot de passe vide.')
add(en='That profile is not in this install.',
    zh='这个安装里没有该用户。', ja='このインストールにそのプロフィールはありません。', de='Dieses Profil gibt es in dieser Installation nicht.', es='Ese perfil no está en esta instalación.',
    ru='В этой установке нет такого профиля.', pt='Esse perfil não está nesta instalação.', ko='이 설치에 그 프로필이 없습니다.', fr='Ce profil n’existe pas dans cette installation.')
add(en='The default profile stays.',
    zh='默认用户不能删除。', ja='既定のプロフィールは削除できません。', de='Das Standardprofil bleibt.', es='El perfil por defecto se queda.',
    ru='Профиль по умолчанию остаётся.', pt='O perfil padrão fica.', ko='기본 프로필은 그대로 둡니다.', fr='Le profil par défaut reste.')
add(en='Choose another profile before deleting this one.',
    zh='请先选择另一个用户，再删除这个。', ja='このプロフィールを削除する前に、別のプロフィールを選んでください。', de='Wähle ein anderes Profil, bevor du dieses löschst.', es='Elige otro perfil antes de borrar este.',
    ru='Сначала выберите другой профиль, потом удаляйте этот.', pt='Escolha outro perfil antes de excluir este.', ko='이 프로필을 삭제하려면 먼저 다른 프로필을 선택하세요.', fr='Choisissez un autre profil avant de supprimer celui-ci.')
add(en='Close Nostroma and open it as another profile before deleting this one.',
    zh='请先关闭 Nostroma，以其他用户打开，再删除这个。', ja='Nostroma を閉じ、別のプロフィールで開いてから、これを削除してください。', de='Schließe Nostroma, öffne es als anderes Profil und lösche dann dieses.', es='Cierra Nostroma, ábrelo como otro perfil y después borra este.',
    ru='Закройте Nostroma, откройте его как другой профиль, затем удаляйте этот.', pt='Feche o Nostroma, abra-o como outro perfil e depois exclua este.', ko='Nostroma를 닫고 다른 프로필로 연 다음 삭제하세요.', fr='Fermez Nostroma, rouvrez-le en tant qu’autre profil, puis supprimez celui-ci.')
add(en='That profile has no folder of its own to delete.',
    zh='该用户没有自己的文件夹可删除。', ja='そのプロフィールには削除する独自のフォルダーがありません。', de='Dieses Profil hat keinen eigenen Ordner zum Löschen.', es='Ese perfil no tiene carpeta propia que borrar.',
    ru='У этого профиля нет своей папки, которую можно удалить.', pt='Esse perfil não tem pasta própria para excluir.', ko='그 프로필에는 삭제할 자체 폴더가 없습니다.', fr='Ce profil n’a pas de dossier propre à supprimer.')
add(en='Close and open Nostroma to start as that profile.',
    zh='请关闭并重新打开 Nostroma，以该用户启动。', ja='そのプロフィールで始めるには、Nostroma を閉じて開き直してください。', de='Schließe und öffne Nostroma, um als dieses Profil zu starten.', es='Cierra y abre Nostroma para iniciar como ese perfil.',
    ru='Закройте и откройте Nostroma, чтобы запуститься как этот профиль.', pt='Feche e abra o Nostroma para iniciar como esse perfil.', ko='그 프로필로 시작하려면 Nostroma를 닫았다가 다시 여세요.', fr='Fermez et rouvrez Nostroma pour démarrer en tant que ce profil.')
add(en='Too many wrong passwords. Try again in {0} second.',
    zh='密码错误次数太多。请在 {0} 秒后重试。', ja='パスワードの間違いが多すぎます。{0}秒後にもう一度お試しください。', de='Zu viele falsche Passwörter. Versuch es in {0} Sekunde noch einmal.', es='Demasiadas contraseñas incorrectas. Prueba de nuevo en {0} segundo.',
    ru='Слишком много неверных паролей. Повторите через {0} секунду.', pt='Senhas erradas demais. Tente de novo em {0} segundo.', ko='잘못된 비밀번호가 너무 많습니다. {0}초 후에 다시 시도하세요.', fr='Trop de mots de passe erronés. Réessayez dans {0} seconde.')
add(en='Too many wrong passwords. Try again in {0} seconds.',
    zh='密码错误次数太多。请在 {0} 秒后重试。', ja='パスワードの間違いが多すぎます。{0}秒後にもう一度お試しください。', de='Zu viele falsche Passwörter. Versuch es in {0} Sekunden noch einmal.', es='Demasiadas contraseñas incorrectas. Prueba de nuevo en {0} segundos.',
    ru='Слишком много неверных паролей. Повторите через {0} секунд.', pt='Senhas erradas demais. Tente de novo em {0} segundos.', ko='잘못된 비밀번호가 너무 많습니다. {0}초 후에 다시 시도하세요.', fr='Trop de mots de passe erronés. Réessayez dans {0} secondes.')
add(en='Too many wrong passwords. Try again in {0} minute.',
    zh='密码错误次数太多。请在 {0} 分钟后重试。', ja='パスワードの間違いが多すぎます。{0}分後にもう一度お試しください。', de='Zu viele falsche Passwörter. Versuch es in {0} Minute noch einmal.', es='Demasiadas contraseñas incorrectas. Prueba de nuevo en {0} minuto.',
    ru='Слишком много неверных паролей. Повторите через {0} минуту.', pt='Senhas erradas demais. Tente de novo em {0} minuto.', ko='잘못된 비밀번호가 너무 많습니다. {0}분 후에 다시 시도하세요.', fr='Trop de mots de passe erronés. Réessayez dans {0} minute.')
add(en='Too many wrong passwords. Try again in {0} minutes.',
    zh='密码错误次数太多。请在 {0} 分钟后重试。', ja='パスワードの間違いが多すぎます。{0}分後にもう一度お試しください。', de='Zu viele falsche Passwörter. Versuch es in {0} Minuten noch einmal.', es='Demasiadas contraseñas incorrectas. Prueba de nuevo en {0} minutos.',
    ru='Слишком много неверных паролей. Повторите через {0} минут.', pt='Senhas erradas demais. Tente de novo em {0} minutos.', ko='잘못된 비밀번호가 너무 많습니다. {0}분 후에 다시 시도하세요.', fr='Trop de mots de passe erronés. Réessayez dans {0} minutes.')

add(en='That password does not open this profile.',
    zh='该密码打不开当前用户。', ja='そのパスワードではこのプロフィールを開けません。', de='Dieses Passwort öffnet dieses Profil nicht.',
    es='Esa contraseña no abre este perfil.', ru='Этот пароль не открывает этот профиль.', pt='Essa senha não abre este perfil.',
    ko='그 비밀번호로는 이 프로필을 열 수 없습니다.', fr='Ce mot de passe n’ouvre pas ce profil.')


def only_once(texts):
    """Stops, writing nothing, if a new English string already lives in another English set: that would be the same sentence under a second id, and the
    two then drift apart (that is how s1150/fx157 and s3273/fxpr1 happened). Texts this file already carries are its own and are not checked."""
    own_path = here / "ui-en.json"
    own = set(json.loads(own_path.read_text(encoding="utf-8")).values()) if own_path.exists() else set()
    elsewhere = {}
    main = here / "en.json"
    for other in sorted({*here.glob("*-en.json"), *([main] if main.exists() else [])}):
        if other.name == "ui-en.json":
            continue
        for key, value in json.loads(other.read_text(encoding="utf-8")).items():
            elsewhere.setdefault(value, f"{other.name}:{key}")
    for text in texts:
        if text not in own and text in elsewhere:
            raise SystemExit(f"ui-en.json: {text!r} already lives in {elsewhere[text]}. One id per text: use that id instead of a second one.")


# The restart that never reached the host (the browser said "Failed to fetch" in English). At the end of the list:
# the keys above it keep the numbers they already have in the nine files.
add(en="The restart did not reach the host. Close Nostroma and open it again.",
    zh="重启请求没有送达主机。请关闭 Nostroma 后重新打开。",
    ja="再起動の要求がホストに届きませんでした。Nostroma を閉じて、もう一度開いてください。",
    de="Der Neustart hat den Host nicht erreicht. Schließe Nostroma und öffne es erneut.",
    es="El reinicio no llegó al host. Cierra Nostroma y ábrelo de nuevo.",
    ru="Запрос на перезапуск не дошёл до хоста. Закройте Nostroma и откройте снова.",
    pt="O reinício não chegou ao host. Feche o Nostroma e abra de novo.",
    ko="재시작 요청이 호스트에 전달되지 않았습니다. Nostroma를 닫았다가 다시 여세요.",
    fr="Le redémarrage n'a pas atteint l'hôte. Fermez Nostroma et rouvrez-le.")

# #14 the changes screen: the files a commit would carry, the diff of each, and the kind of each change.
# "changed" and "new" already have an id in en.json (s2968, s2966), so they are not repeated here.
add(en="Looking at the changes…",
    zh="正在查看更改…", ja="変更を確認しています…", de="Änderungen werden geprüft…", es="Comprobando los cambios…",
    ru="Проверяем изменения…", pt="Verificando as alterações…", ko="변경 사항을 확인하는 중…", fr="Vérification des modifications…")
add(en="Couldn't read the changes",
    zh="无法读取更改", ja="変更を読み取れませんでした", de="Die Änderungen konnten nicht gelesen werden", es="No se pudieron leer los cambios",
    ru="Не удалось прочитать изменения", pt="Não foi possível ler as alterações", ko="변경 사항을 읽지 못했습니다", fr="Impossible de lire les modifications")
add(en="Save {0}",
    zh="保存 {0}", ja="{0} を保存", de="{0} speichern", es="Guardar {0}",
    ru="Сохранить {0}", pt="Salvar {0}", ko="{0} 저장", fr="Enregistrer {0}")
add(en="Binary file: its contents are not shown.",
    zh="二进制文件：不显示其内容。", ja="バイナリファイルです。内容は表示されません。", de="Binärdatei: Der Inhalt wird nicht angezeigt.", es="Archivo binario: su contenido no se muestra.",
    ru="Двоичный файл: его содержимое не показывается.", pt="Arquivo binário: o conteúdo não é mostrado.", ko="바이너리 파일입니다. 내용은 표시되지 않습니다.", fr="Fichier binaire : son contenu n’est pas affiché.")
add(en="Show the change",
    zh="显示更改", ja="変更を表示", de="Änderung anzeigen", es="Mostrar el cambio",
    ru="Показать изменение", pt="Mostrar a alteração", ko="변경 사항 보기", fr="Afficher la modification")
add(en="This change is longer than the panel shows.",
    zh="此更改比面板显示的内容更长。", ja="この変更はパネルに表示されるより長いです。", de="Diese Änderung ist länger, als das Fenster zeigt.", es="Este cambio es más largo de lo que muestra el panel.",
    ru="Это изменение длиннее, чем показывает панель.", pt="Esta alteração é maior do que o painel mostra.", ko="이 변경 사항은 패널에 표시되는 것보다 깁니다.", fr="Cette modification est plus longue que ce que le panneau affiche.")
add(en="Nothing is waiting to be saved.",
    zh="没有等待保存的内容。", ja="保存待ちの変更はありません。", de="Nichts wartet auf das Speichern.", es="No hay nada esperando para guardarse.",
    ru="Сохранять нечего.", pt="Não há nada esperando para ser salvo.", ko="저장할 항목이 없습니다.", fr="Rien n’attend d’être enregistré.")
add(en="Only the first 60 changed files are listed.",
    zh="只列出前 60 个更改的文件。", ja="変更されたファイルは最初の 60 個だけ表示されます。", de="Es werden nur die ersten 60 geänderten Dateien aufgeführt.", es="Solo se muestran los primeros 60 archivos modificados.",
    ru="Показаны только первые 60 изменённых файлов.", pt="Apenas os primeiros 60 arquivos alterados são listados.", ko="변경된 파일은 처음 60개만 표시됩니다.", fr="Seuls les 60 premiers fichiers modifiés sont listés.")
add(en="added", zh="新增", ja="追加", de="hinzugefügt", es="añadido", ru="добавлен", pt="adicionado", ko="추가됨", fr="ajouté")
add(en="deleted", zh="删除", ja="削除", de="gelöscht", es="eliminado", ru="удалён", pt="excluído", ko="삭제됨", fr="supprimé")
add(en="renamed", zh="重命名", ja="名前変更", de="umbenannt", es="renombrado", ru="переименован", pt="renomeado", ko="이름 변경됨", fr="renommé")
add(en="copied", zh="复制", ja="コピー", de="kopiert", es="copiado", ru="скопирован", pt="copiado", ko="복사됨", fr="copié")
add(en="conflict", zh="冲突", ja="競合", de="Konflikt", es="conflicto", ru="конфликт", pt="conflito", ko="충돌", fr="conflit")

# The project-settings strings and the tree's collapse controls were appended to the catalogs after this list was last
# generated. They live here now so a rerun writes them with their ids instead of dropping them (ui123..ui130).
add(en="Project settings…",
    zh="项目设置…", ja="プロジェクト設定…", de="Projekteinstellungen…", es="Ajustes del proyecto…", ru="Настройки проекта…", pt="Definições do projeto…", ko="프로젝트 설정…", fr="Réglages du projet…")
add(en="Project settings",
    zh="项目设置", ja="プロジェクト設定", de="Projekteinstellungen", es="Ajustes del proyecto", ru="Настройки проекта", pt="Definições do projeto", ko="프로젝트 설정", fr="Réglages du projet")
add(en="A chat started in this project begins with these. A chat keeps the choices you make in it.",
    zh="在此项目中开始的对话以这些设置为准。每个对话都会保留你在其中所做的选择。", ja="このプロジェクトで開始したチャットはこの設定で始まります。チャットごとに選択内容が保たれます。", de="Ein in diesem Projekt begonnener Chat startet mit diesen Einstellungen. Ein Chat behält die Auswahl, die du in ihm triffst.", es="Un chat iniciado en este proyecto empieza con estos ajustes. Cada chat conserva las opciones que elijas en él.", ru="Чат, начатый в этом проекте, стартует с этих настроек. Каждый чат сохраняет сделанный в нём выбор.", pt="Um chat iniciado neste projeto começa com estas opções. Cada chat mantém as escolhas que fizer nele.", ko="이 프로젝트에서 시작한 채팅은 이 설정으로 시작합니다. 각 채팅은 그 안에서 고른 선택을 유지합니다.", fr="Un chat lancé dans ce projet commence avec ces réglages. Un chat garde les choix que vous y faites.")
add(en="The model loaded in the app",
    zh="应用中已加载的模型", ja="アプリで読み込んだモデル", de="Das in der App geladene Modell", es="El modelo cargado en la app", ru="Модель, загруженная в приложении", pt="O modelo carregado na app", ko="앱에 로드된 모델", fr="Le modèle chargé dans l’app")
add(en="Connected tools run with the local model. They stay off while this project starts on an API model.",
    zh="已连接的工具随本地模型运行。本项目改用 API 模型启动时，它们保持关闭。", ja="接続したツールはローカルモデルで動きます。このプロジェクトが API モデルで始まる間はオフのままです。", de="Verbundene Werkzeuge laufen mit dem lokalen Modell. Sie bleiben aus, solange dieses Projekt mit einem API-Modell startet.", es="Las herramientas conectadas funcionan con el modelo local. Quedan apagadas mientras este proyecto empiece con un modelo de API.", ru="Подключённые инструменты работают с локальной моделью. Они остаются выключенными, пока этот проект запускается на модели API.", pt="As ferramentas ligadas funcionam com o modelo local. Ficam desligadas enquanto este projeto começar com um modelo de API.", ko="연결된 도구는 로컬 모델로 실행됩니다. 이 프로젝트가 API 모델로 시작하는 동안에는 꺼진 상태로 유지됩니다.", fr="Les outils connectés fonctionnent avec le modèle local. Ils restent désactivés tant que ce projet démarre sur un modèle d’API.")
add(en="Use connected tools",
    zh="使用已连接的工具", ja="接続したツールを使う", de="Verbundene Werkzeuge verwenden", es="Usar herramientas conectadas", ru="Использовать подключённые инструменты", pt="Usar ferramentas ligadas", ko="연결된 도구 사용", fr="Utiliser les outils connectés")
add(en="Collapse all",
    zh="全部收起", ja="すべて折りたたむ", de="Alle einklappen", es="Plegar todo", ru="Свернуть всё", pt="Recolher tudo", ko="모두 접기", fr="Tout replier")
add(en="Expand all",
    zh="全部展开", ja="すべて展開", de="Alle ausklappen", es="Desplegar todo", ru="Развернуть всё", pt="Expandir tudo", ko="모두 펼치기", fr="Tout déplier")

# Deleting several chats at once, from a project's own menu
add(en="Delete chats…",
    zh="删除对话…", ja="チャットを削除…", de="Chats löschen…", es="Eliminar chats…",
    ru="Удалить чаты…", pt="Excluir conversas…", ko="대화 삭제…", fr="Supprimer des chats…")
add(en="Choose the chats to delete",
    zh="选择要删除的对话", ja="削除するチャットを選択", de="Wähle die Chats zum Löschen", es="Elige los chats que quieres eliminar",
    ru="Выберите чаты для удаления", pt="Escolha as conversas que quer excluir", ko="삭제할 대화를 선택하세요", fr="Choisissez les chats à supprimer")
add(en="Select all",
    zh="全选", ja="すべて選択", de="Alle auswählen", es="Seleccionar todo",
    ru="Выбрать все", pt="Selecionar tudo", ko="전체 선택", fr="Tout sélectionner")
add(en="Delete {0} chats",
    zh="删除 {0} 个对话", ja="{0} 件のチャットを削除", de="{0} Chats löschen", es="Eliminar {0} chats",
    ru="Удалить чаты: {0}", pt="Excluir {0} conversas", ko="대화 {0}개 삭제", fr="Supprimer {0} chats")
add(en="Delete these chats?",
    zh="删除这些对话？", ja="これらのチャットを削除しますか？", de="Diese Chats löschen?", es="¿Eliminar estos chats?",
    ru="Удалить эти чаты?", pt="Excluir estas conversas?", ko="이 대화를 삭제할까요?", fr="Supprimer ces chats?")
add(en="The chats are removed for good. Files in the project stay on your computer.",
    zh="对话将被永久删除。项目中的文件仍保留在你的电脑上。", ja="チャットは完全に削除されます。プロジェクト内のファイルはパソコンに残ります。",
    de="Die Chats werden endgültig entfernt. Die Dateien im Projekt bleiben auf deinem Computer.", es="Los chats se eliminan para siempre. Los archivos del proyecto quedan en tu computadora.",
    ru="Чаты удаляются навсегда. Файлы проекта остаются на компьютере.", pt="As conversas são excluídas de vez. Os arquivos do projeto ficam no seu computador.",
    ko="대화는 완전히 삭제됩니다. 프로젝트의 파일은 컴퓨터에 그대로 남습니다.", fr="Les chats sont supprimés définitivement. Les fichiers du projet restent sur votre ordinateur.")
# The same button for a single chat: "Delete 1 chats" reads wrong, so the count has a singular form.
add(en="Delete {0} chat",
    zh="删除 {0} 个对话", ja="{0} 件のチャットを削除", de="{0} Chat löschen", es="Eliminar {0} chat",
    ru="Удалить {0} чат", pt="Excluir {0} conversa", ko="대화 {0}개 삭제", fr="Supprimer {0} chat")

# The rail's chat tiles carry only a title as their label; this says, in words, what the dot means, so a screen reader
# announces the chat as unread instead of reading the same name as every other tile.
add(en="{0} (unread)",
    zh="{0}（未读）", ja="{0}（未読）", de="{0} (ungelesen)", es="{0} (sin leer)",
    ru="{0} (не прочитано)", pt="{0} (não lida)", ko="{0} (읽지 않음)", fr="{0} (non lu)")

# The same tile while its chat is answering: the ring is visual and the link's label overrides it, so the state has to
# be in words here too.
add(en="{0} (working)",
    zh="{0}（正在回复）", ja="{0}（応答中）", de="{0} (antwortet)", es="{0} (respondiendo)",
    ru="{0} (отвечает)", pt="{0} (respondendo)", ko="{0} (응답 중)", fr="{0} (en train de répondre)")

only_once(entry["en"] for entry in S)


for lang in LANGS:
    data = {}
    for i, entry in enumerate(S):
        text = entry[lang]
        assert sorted(re.findall(r"\{\d+\}", entry["en"])) == sorted(re.findall(r"\{\d+\}", text)), (lang, entry["en"], text)
        data[f"ui{i + 1:02d}"] = french(text) if lang == "fr" else text
    (here / f"ui-{lang}.json").write_text(json.dumps(data, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
print("written", len(S), "strings in", len(LANGS), "languages")
