"""Writes src/locales/plan-<lang>.json: the words of the download plan (the eviction question, the space warning, the
download time, the short-disk message and the kept-model refusal) in all nine languages.
Run from apps/host:  python scripts/make-plan-locales.py
Every entry names all nine languages; the keys are pl01.. in the order of S. plan-en.json is the English source.
Placeholders ({0}, {1}, ...) must be kept in every language. A separate file keeps this work from colliding with the
other catalogs (the same reason pick-, upd-, df2- and the others exist)."""
import json
import re
from pathlib import Path

LANGS = ["en", "zh", "ja", "de", "es", "ru", "pt", "ko", "fr"]
S = []


def add(en, zh, ja, de, es, ru, pt, ko, fr):
    S.append(dict(en=en, zh=zh, ja=ja, de=de, es=es, ru=ru, pt=pt, ko=ko, fr=fr))


# 01-02: list joining (two items, and a further item with its separator)
add("{0} and {1}",
    "{0} 和 {1}", "{0}、{1}", "{0} und {1}", "{0} y {1}", "{0} и {1}", "{0} e {1}", "{0} 및 {1}", "{0} et {1}")
add(", {0}",
    "、{0}", "、{0}", ", {0}", ", {0}", ", {0}", ", {0}", ", {0}", ", {0}")

# 03-06: how long loading again takes
add("about {0} seconds",
    "约 {0} 秒", "約 {0} 秒", "etwa {0} Sekunden", "unos {0} segundos", "около {0} секунд", "cerca de {0} segundos",
    "약 {0}초", "environ {0} secondes")
add("about 1 second",
    "约 1 秒", "約 1 秒", "etwa 1 Sekunde", "1 segundo", "около 1 секунды", "cerca de 1 segundo", "약 1초",
    "environ 1 seconde")
add("about a minute",
    "约 1 分钟", "約 1 分", "etwa eine Minute", "alrededor de un minuto", "около минуты", "cerca de um minuto", "약 1분",
    "environ une minute")
add("about {0} minutes",
    "约 {0} 分钟", "約 {0} 分", "etwa {0} Minuten", "unos {0} minutos", "около {0} минут", "cerca de {0} minutos",
    "약 {0}분", "environ {0} minutes")

# 07-10: the clauses of the eviction question
add("replaces the engine of {0}",
    "会替换 {0} 的引擎", "{0} のエンジンの置き換え", "wird die Engine von {0} ersetzt", "sustituye el motor de {0}",
    "потребуется заменить движок {0}", "substitui o motor de {0}", "{0}의 엔진을 교체", "remplace le moteur de {0}")
add("rewrites a file {0} has open",
    "会重写 {0} 正在使用的文件", "{0} が開いているファイルの書き換え", "wird eine Datei neu geschrieben, die {0} geöffnet hat",
    "reescribe un archivo que {0} tiene abierto", "потребуется перезаписать файл, открытый в {0}",
    "reescreve um arquivo que {0} tem aberto", "{0}에서 열어 둔 파일 다시 쓰기", "réécrit un fichier que {0} a ouvert")
add("rewrites a file {0} have open",
    "会重写 {0} 正在使用的文件", "{0} が開いているファイルの書き換え", "wird eine Datei neu geschrieben, die {0} geöffnet haben",
    "reescribe un archivo que {0} tienen abierto", "потребуется перезаписать файл, который держат открытым {0}",
    "reescreve um arquivo que {0} têm aberto", "{0}에서 열어 둔 파일 다시 쓰기", "réécrit un fichier que {0} ont ouvert")
add("needs the memory of {0}",
    "需要 {0} 的内存", "{0} のメモリー", "wird der Arbeitsspeicher von {0} benötigt", "necesita la memoria de {0}",
    "потребуется память {0}", "precisa da memória de {0}", "{0}의 메모리", "a besoin de la mémoire de {0}")

# 11-14: the eviction question (singular and plural, with and without a reload time)
add("Preparing this model {0}. Stopping it frees {1}. Continue?",
    "准备此模型{0}。停止它会释放 {1}。继续吗？", "このモデルを準備するには、{0}が必要です。停止すると{1}が解放されます。続けますか？",
    "Bei der Vorbereitung dieses Modells {0}. Stoppen gibt {1} frei. Weiter?",
    "Preparar este modelo {0}. Detenerlo libera {1}. ¿Continuar?",
    "Чтобы подготовить эту модель, {0}. Её остановка освободит {1}. Продолжить?",
    "Preparar este modelo {0}. Interrompê-lo libera {1}. Continuar?",
    "이 모델을 준비하려면 다음이 필요합니다: {0}. 중지하면 {1}가 확보됩니다. 계속할까요?",
    "Préparer ce modèle {0}. L'arrêter libère {1}. Continuer ?")
add("Preparing this model {0}. Stopping it frees {1}, and loading it again takes {2}. Continue?",
    "准备此模型{0}。停止它会释放 {1}，再次加载需要 {2}。继续吗？",
    "このモデルを準備するには、{0}が必要です。停止すると{1}が解放されます。再読み込みには{2}かかります。続けますか？",
    "Bei der Vorbereitung dieses Modells {0}. Stoppen gibt {1} frei, und erneutes Laden dauert {2}. Weiter?",
    "Preparar este modelo {0}. Detenerlo libera {1}, y volver a cargarlo tarda {2}. ¿Continuar?",
    "Чтобы подготовить эту модель, {0}. Её остановка освободит {1}, а повторная загрузка займёт {2}. Продолжить?",
    "Preparar este modelo {0}. Interrompê-lo libera {1}, e recarregá-lo leva {2}. Continuar?",
    "이 모델을 준비하려면 다음이 필요합니다: {0}. 중지하면 {1}가 확보됩니다. 다시 불러오는 시간은 {2}입니다. 계속할까요?",
    "Préparer ce modèle {0}. L'arrêter libère {1}, et le recharger prend {2}. Continuer ?")
add("Preparing this model {0}. Stopping them frees {1}. Continue?",
    "准备此模型{0}。停止它们会释放 {1}。继续吗？", "このモデルを準備するには、{0}が必要です。停止すると{1}が解放されます。続けますか？",
    "Bei der Vorbereitung dieses Modells {0}. Sie zu stoppen gibt {1} frei. Weiter?",
    "Preparar este modelo {0}. Detenerlos libera {1}. ¿Continuar?",
    "Чтобы подготовить эту модель, {0}. Их остановка освободит {1}. Продолжить?",
    "Preparar este modelo {0}. Interrompê-los libera {1}. Continuar?",
    "이 모델을 준비하려면 다음이 필요합니다: {0}. 중지하면 {1}가 확보됩니다. 계속할까요?",
    "Préparer ce modèle {0}. Les arrêter libère {1}. Continuer ?")
add("Preparing this model {0}. Stopping them frees {1}, and loading them again takes {2}. Continue?",
    "准备此模型{0}。停止它们会释放 {1}，再次加载需要 {2}。继续吗？",
    "このモデルを準備するには、{0}が必要です。停止すると{1}が解放されます。再読み込みには{2}かかります。続けますか？",
    "Bei der Vorbereitung dieses Modells {0}. Sie zu stoppen gibt {1} frei, und erneutes Laden dauert {2}. Weiter?",
    "Preparar este modelo {0}. Detenerlos libera {1}, y volver a cargarlos tarda {2}. ¿Continuar?",
    "Чтобы подготовить эту модель, {0}. Их остановка освободит {1}, а повторная загрузка займёт {2}. Продолжить?",
    "Preparar este modelo {0}. Interrompê-los libera {1}, e recarregá-los leva {2}. Continuar?",
    "이 모델을 준비하려면 다음이 필요합니다: {0}. 중지하면 {1}가 확보됩니다. 다시 불러오는 시간은 {2}입니다. 계속할까요?",
    "Préparer ce modèle {0}. Les arrêter libère {1}, et les recharger prend {2}. Continuer ?")

# 15-17: the memory a stop frees
add("{0} GB of memory",
    "{0} GB 内存", "{0} GB のメモリー", "{0} GB Arbeitsspeicher", "{0} GB de memoria", "{0} ГБ памяти",
    "{0} GB de memória", "{0} GB 메모리", "{0} Go de mémoire")
add("its memory",
    "其内存", "そのメモリー", "seinen Arbeitsspeicher", "su memoria", "её память", "sua memória", "해당 메모리", "sa mémoire")
add("their memory",
    "其内存", "それらのメモリー", "ihren Arbeitsspeicher", "su memoria", "их память", "sua memória", "해당 메모리", "leur mémoire")

# 18-19: the warning about other downloaded models
add("Another downloaded model uses {0} GB. Deleting it in Manage models frees that space.",
    "另一个已下载的模型占用 {0} GB。在“管理模型”中删除它会释放该空间。",
    "別のダウンロード済みモデルが {0} GB を使用しています。「モデルを管理」で削除すると、その容量が解放されます。",
    "Ein anderes heruntergeladenes Modell belegt {0} GB. Wenn Sie es unter „Modelle verwalten“ löschen, wird dieser Platz frei.",
    "Otro modelo descargado usa {0} GB. Eliminarlo en Gestionar modelos libera ese espacio.",
    "Другая загруженная модель занимает {0} ГБ. Если удалить её в разделе «Управление моделями», это место освободится.",
    "Outro modelo baixado usa {0} GB. Excluí-lo em Gerenciar modelos libera esse espaço.",
    "다운로드한 다른 모델이 {0} GB를 사용합니다. 모델 관리에서 삭제하면 해당 공간이 확보됩니다.",
    "Un autre modèle téléchargé occupe {0} Go. Le supprimer dans Gérer les modèles libère cet espace.")
add("The other {1} downloaded models use {0} GB in total. Deleting them all in Manage models frees at least {2} GB.",
    "其他 {1} 个已下载的模型共占用 {0} GB。在“管理模型”中全部删除至少可释放 {2} GB。",
    "他にダウンロード済みの {1} 個のモデルが合計 {0} GB を使用しています。「モデルを管理」ですべて削除すると、少なくとも {2} GB が解放されます。",
    "Die anderen {1} heruntergeladenen Modelle belegen insgesamt {0} GB. Wenn Sie sie alle unter „Modelle verwalten“ löschen, werden mindestens {2} GB frei.",
    "Los otros {1} modelos descargados usan {0} GB en total. Eliminarlos todos en Gestionar modelos libera al menos {2} GB.",
    "Остальные загруженные модели ({1}) занимают в сумме {0} ГБ. Если удалить их все в разделе «Управление моделями», освободится как минимум {2} ГБ.",
    "Os outros {1} modelos baixados usam {0} GB no total. Excluí-los todos em Gerenciar modelos libera pelo menos {2} GB.",
    "다른 다운로드 모델 {1}개가 총 {0} GB를 사용합니다. 모델 관리에서 모두 삭제하면 최소 {2} GB가 확보됩니다.",
    "Les autres {1} modèles téléchargés occupent au total {0} Go. Les supprimer tous dans Gérer les modèles libère au moins {2} Go.")

# 20: the download time line
add("about 20-90 minutes, mostly the download; the PC stays usable",
    "约 20-90 分钟，主要是下载；电脑仍可正常使用",
    "約 20～90 分（ほとんどがダウンロード）。PC は引き続き使えます",
    "etwa 20–90 Minuten, überwiegend der Download; der PC bleibt nutzbar",
    "unos 20-90 minutos, sobre todo de descarga; el equipo se puede seguir usando",
    "около 20–90 минут, в основном загрузка; компьютером можно пользоваться",
    "cerca de 20-90 minutos, principalmente o download; o PC continua utilizável",
    "약 20~90분, 대부분 다운로드이며 PC는 계속 사용할 수 있습니다",
    "environ 20-90 minutes, surtout le téléchargement ; le PC reste utilisable")

# 21: the short-disk message
add("Not enough free disk space for {0}: about {1} GB needed in {2} and {3} GB free; free some space or choose another data folder on a bigger drive (for example, D:\\Nostroma-data)",
    "{0} 的磁盘可用空间不足：{2} 需要约 {1} GB，当前可用 {3} GB；请释放空间，或在更大的驱动器上选择其他数据文件夹（例如 D:\\Nostroma-data）",
    "{0} のディスク空き容量が不足しています。{2} に約 {1} GB が必要ですが、空きは {3} GB です。容量を空けるか、より大きなドライブの別のデータフォルダーを選んでください（例: D:\\Nostroma-data）",
    "Nicht genug freier Speicherplatz für {0}: In {2} werden etwa {1} GB benötigt, {3} GB sind frei. Gib Speicherplatz frei oder wähle einen anderen Datenordner auf einem größeren Laufwerk (zum Beispiel D:\\Nostroma-data).",
    "No hay suficiente espacio libre en disco para {0}: se necesitan unos {1} GB en {2} y hay {3} GB libres; libera espacio o elige otra carpeta de datos en una unidad más grande (por ejemplo, D:\\Nostroma-data)",
    "Недостаточно свободного места на диске для {0}: в {2} нужно около {1} ГБ, свободно {3} ГБ. Освободите место или выберите другую папку данных на более крупном диске (например, D:\\Nostroma-data).",
    "Espaço livre em disco insuficiente para {0}: são necessários cerca de {1} GB em {2} e há {3} GB livres; libere espaço ou escolha outra pasta de dados numa unidade maior (por exemplo, D:\\Nostroma-data).",
    "{0}의 디스크 여유 공간이 부족합니다. {2}에 약 {1} GB가 필요하지만 {3} GB만 남아 있습니다. 공간을 확보하거나 더 큰 드라이브의 다른 데이터 폴더를 선택하세요(예: D:\\Nostroma-data).",
    "Pas assez d'espace disque libre pour {0} : environ {1} Go sont nécessaires dans {2}, et {3} Go sont libres ; libérez de l'espace ou choisissez un autre dossier de données sur un disque plus grand (par exemple, D:\\Nostroma-data).")

# 22-23: the kept-model refusal (singular and plural)
add("{0} is set to stay in memory, so preparing files did not stop it. Unload it in Models, or set “{1}” above zero, then try again.",
    "{0} 已设置为保留在内存中，因此准备文件时没有停止它。请在“管理模型”中将其从内存卸载，或将“{1}”设为大于零后重试。",
    "{0} はメモリーに残す設定になっているため、ファイルの準備で停止しませんでした。「モデルを管理」で読み込みを解除するか、「{1}」を 0 より大きくしてから再試行してください。",
    "{0} ist so eingestellt, dass es im Arbeitsspeicher bleibt, deshalb wurde es beim Vorbereiten der Dateien nicht gestoppt. Entlade es in Modelle, oder setze „{1}“ auf einen Wert über null und versuche es dann erneut.",
    "{0} está configurado para permanecer en la memoria, así que preparar los archivos no lo detuvo. Descárgalo de la memoria en Modelos, o pon «{1}» por encima de cero y vuelve a intentarlo.",
    "{0} настроена так, чтобы оставаться в памяти, поэтому подготовка файлов не остановила её. Выгрузите её в разделе «Модели» или установите для «{1}» значение больше нуля и повторите попытку.",
    "{0} está configurado para permanecer na memória, por isso preparar os arquivos não o interrompeu. Descarregue-o em Modelos, ou defina “{1}” acima de zero e tente novamente.",
    "{0}이(가) 메모리에 남도록 설정되어 있어 파일을 준비할 때 중지되지 않았습니다. 모델 관리에서 메모리에서 해제하거나 “{1}”을(를) 0보다 크게 설정한 후 다시 시도하세요.",
    "{0} est configuré pour rester en mémoire, la préparation des fichiers ne l'a donc pas arrêté. Déchargez-le dans Modèles, ou réglez « {1} » au-dessus de zéro, puis réessayez.")
add("{0} are set to stay in memory, so preparing files did not stop them. Unload them in Models, or set “{1}” above zero, then try again.",
    "{0} 已设置为保留在内存中，因此准备文件时没有停止它们。请在“管理模型”中将它们从内存卸载，或将“{1}”设为大于零后重试。",
    "{0} はメモリーに残す設定になっているため、ファイルの準備で停止しませんでした。「モデルを管理」で読み込みを解除するか、「{1}」を 0 より大きくしてから再試行してください。",
    "{0} sind so eingestellt, dass sie im Arbeitsspeicher bleiben, deshalb wurden sie beim Vorbereiten der Dateien nicht gestoppt. Entlade sie in Modelle, oder setze „{1}“ auf einen Wert über null und versuche es dann erneut.",
    "{0} están configurados para permanecer en la memoria, así que preparar los archivos no los detuvo. Descárgalos de la memoria en Modelos, o pon «{1}» por encima de cero y vuelve a intentarlo.",
    "{0} настроены так, чтобы оставаться в памяти, поэтому подготовка файлов не остановила их. Выгрузите их в разделе «Модели» или установите для «{1}» значение больше нуля и повторите попытку.",
    "{0} estão configurados para permanecer na memória, por isso preparar os arquivos não os interrompeu. Descarregue-os em Modelos, ou defina “{1}” acima de zero e tente novamente.",
    "{0}이(가) 메모리에 남도록 설정되어 있어 파일을 준비할 때 중지되지 않았습니다. 모델 관리에서 모두 메모리에서 해제하거나 “{1}”을 0보다 크게 설정한 후 다시 시도하세요.",
    "{0} sont configurés pour rester en mémoire, la préparation des fichiers ne les a donc pas arrêtés. Déchargez-les dans Modèles, ou réglez « {1} » au-dessus de zéro, puis réessayez.")

here = Path(__file__).resolve().parent.parent / "src" / "locales"
NBSP = "\u00a0"


def french(text):
    text = re.sub(r"(?<=[A-Za-zÀ-ſ])'(?=[A-Za-zÀ-ſ{])", "’", text)
    text = re.sub(r"(?<=\S) ([:;?!])", NBSP + r"\1", text)
    text = re.sub(r"(?<=[\d}]) %", NBSP + "%", text)
    text = re.sub("« ?", "«" + NBSP, text)
    text = re.sub(" ?»", NBSP + "»", text)
    return text


def only_once(texts):
    """Stops, writing nothing, if a new English string already lives in another English set: that would be the same sentence under a second id, and the
    two then drift apart (that is how s1150/fx157 and s3273/fxpr1 happened). Texts this file already carries are its own and are not checked."""
    own_path = here / "plan-en.json"
    own = set(json.loads(own_path.read_text(encoding="utf-8")).values()) if own_path.exists() else set()
    elsewhere = {}
    main = here / "en.json"
    for other in sorted({*here.glob("*-en.json"), *([main] if main.exists() else [])}):
        if other.name == "plan-en.json":
            continue
        for key, value in json.loads(other.read_text(encoding="utf-8")).items():
            elsewhere.setdefault(value, f"{other.name}:{key}")
    for text in texts:
        if text not in own and text in elsewhere:
            raise SystemExit(f"plan-en.json: {text!r} already lives in {elsewhere[text]}. One id per text: use that id instead of a second one.")


only_once(entry["en"] for entry in S)


for lang in LANGS:
    data = {}
    for i, entry in enumerate(S):
        text = entry[lang]
        assert sorted(re.findall(r"\{\d+\}", entry["en"])) == sorted(re.findall(r"\{\d+\}", text)), (lang, entry["en"], text)
        data[f"pl{i + 1:02d}"] = french(text) if lang == "fr" else text
    (here / f"plan-{lang}.json").write_text(json.dumps(data, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
print("written", len(S), "strings in", len(LANGS), "languages")
