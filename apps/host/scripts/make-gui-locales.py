"""Writes src/locales/gui-<lang>.json: the strings of the GUI feedback round 2 (branch f-0291-gui-fb2): the new name and hint of the "Leave room for my work"
choice (it keeps 5-8 GB of memory free; it was "Leave 20% for my work"), the memory-error sentence that names it, and the words of the compact files block
("Delivered to", "Working folder", "{0} files").
Run from apps/host:  python scripts/make-gui-locales.py
Every entry names all nine languages; the keys are gf01.. in the order of S. gui-en.json is the English source. Placeholders ({0}) must be kept in every language.
A separate file keeps this work from colliding with the other catalogs (the same reason pick-, tune-, tools-, fix-, gh-, ui-, engine- and df2- exist)."""
import json
import re
from pathlib import Path

LANGS = ["en", "zh", "ja", "de", "es", "ru", "pt", "ko", "fr"]
S = []


def add(en, zh, ja, de, es, ru, pt, ko, fr):
    S.append(dict(en=en, zh=zh, ja=ja, de=de, es=es, ru=ru, pt=pt, ko=ko, fr=fr))


add("Leave room for my work",
    "为我的工作留出空间", "作業用の余裕を残す", "Platz für meine Arbeit lassen", "Dejar espacio para mi trabajo",
    "Оставить запас для моей работы", "Deixar espaço para o meu trabalho", "내 작업을 위한 여유 남기기", "Garder de la place pour mon travail")
add("Keeps 5-8 GB of memory free for other programs.",
    "为其他程序保留 5-8 GB 空闲内存。", "他のプログラム用に 5～8 GB のメモリを空けておきます。", "Hält 5-8 GB Arbeitsspeicher für andere Programme frei.",
    "Mantiene libres 5-8 GB de memoria para otros programas.", "Оставляет 5-8 ГБ памяти свободными для других программ.",
    "Mantém 5-8 GB de memória livres para outros programas.", "다른 프로그램을 위해 메모리 5-8 GB를 비워 둡니다.", "Garde 5-8 Go de mémoire libres pour les autres programmes.")
add("Close other programs and try again, or choose “Leave room for my work”. In Expert mode you can also turn on the low-RAM option, so part of the model is read from the SSD.",
    "请关闭其他程序后重试，或选择“为我的工作留出空间”。在专家模式下，你还可以开启低内存选项，让部分模型从 SSD 读取。",
    "他のプログラムを閉じてもう一度試すか、「作業用の余裕を残す」を選んでください。エキスパートモードでは低 RAM オプションをオンにして、モデルの一部を SSD から読み込むこともできます。",
    "Schließen Sie andere Programme und versuchen Sie es erneut, oder wählen Sie „Platz für meine Arbeit lassen“. Im Expertenmodus können Sie außerdem die Option für wenig Arbeitsspeicher aktivieren, sodass ein Teil des Modells von der SSD gelesen wird.",
    "Cierre otros programas e inténtelo de nuevo, o elija «Dejar espacio para mi trabajo». En el modo experto también puede activar la opción de poca RAM, para que una parte del modelo se lea desde el SSD.",
    "Закройте другие программы и повторите попытку или выберите «Оставить запас для моей работы». В экспертном режиме можно также включить режим малого объёма ОЗУ, и часть модели будет читаться с SSD.",
    "Feche outros programas e tente novamente, ou escolha “Deixar espaço para o meu trabalho”. No modo especialista, você também pode ativar a opção de pouca RAM, para que parte do modelo seja lida do SSD.",
    "다른 프로그램을 닫고 다시 시도하거나 “내 작업을 위한 여유 남기기”를 선택하세요. 전문가 모드에서는 저RAM 옵션을 켜서 모델의 일부를 SSD에서 읽게 할 수도 있습니다.",
    "Fermez les autres programmes et réessayez, ou choisissez « Garder de la place pour mon travail ». En mode expert, vous pouvez aussi activer l'option de faible RAM : une partie du modèle est alors lue depuis le SSD.")
add("Delivered to",
    "已交付到", "保存先", "Geliefert nach", "Entregado en", "Результат в", "Entregue em", "전달 위치", "Livré dans")
add("Working folder",
    "工作文件夹", "作業フォルダー", "Arbeitsordner", "Carpeta de trabajo", "Рабочая папка", "Pasta de trabalho", "작업 폴더", "Dossier de travail")
add("{0} files",
    "{0} 个文件", "{0} 個のファイル", "{0} Dateien", "{0} archivos", "Файлов: {0}", "{0} arquivos", "파일 {0}개", "{0} fichiers")
# The app window's own bar (the window has no system frame): its minimize and maximize controls. "Restore" and "Close" already have an id.
add("Minimize",
    "最小化", "最小化", "Minimieren", "Minimizar", "Свернуть", "Minimizar", "최소화", "Réduire")
add("Maximize",
    "最大化", "最大化", "Maximieren", "Maximizar", "Развернуть", "Maximizar", "최대화", "Agrandir")
# The bar's controls answer through the host and the shell. When one fails the window stays as it is, so the page names the control
# that did nothing: a close that was asked for and did not happen ("minimise to tray" with no tray icon to bring it back), a
# minimize, or the middle button, which is maximize or restore.
add("The window did not close",
    "窗口没有关闭", "ウィンドウを閉じられませんでした", "Das Fenster wurde nicht geschlossen", "La ventana no se cerró",
    "Окно не закрылось", "A janela não fechou", "창이 닫히지 않았습니다", "La fenêtre n'a pas été fermée")
add("The window did not minimize",
    "窗口没有最小化", "ウィンドウを最小化できませんでした", "Das Fenster wurde nicht minimiert", "La ventana no se minimizó",
    "Окно не свернулось", "A janela não minimizou", "창이 최소화되지 않았습니다", "La fenêtre n'a pas été réduite")
add("The window did not change size",
    "窗口大小没有改变", "ウィンドウの大きさが変わりませんでした", "Die Fenstergröße hat sich nicht geändert", "El tamaño de la ventana no cambió",
    "Размер окна не изменился", "O tamanho da janela não mudou", "창 크기가 바뀌지 않았습니다", "La taille de la fenêtre n'a pas changé")
# The restore dialog counts one file with a singular noun: "1 Datei", not "1 Dateien". The plural above stays for two or more.
add("{0} file",
    "{0} 个文件", "{0} ファイル", "{0} Datei", "{0} archivo", "{0} файл", "{0} arquivo", "파일 {0}개", "{0} fichier")
add("Incomplete downloads",
    "未完成的下载", "未完了のダウンロード", "Unvollständige Downloads", "Descargas incompletas",
    "Незавершённые загрузки", "Downloads incompletos", "완료되지 않은 다운로드", "Téléchargements incomplets")
add("Delete incomplete download?",
    "删除未完成的下载？", "未完了のダウンロードを削除しますか？", "Unvollständigen Download löschen?", "¿Eliminar la descarga incompleta?",
    "Удалить незавершённую загрузку?", "Excluir download incompleto?", "완료되지 않은 다운로드를 삭제할까요?", "Supprimer le téléchargement incomplet ?")
here = Path(__file__).resolve().parent.parent / "src" / "locales"
NBSP = " "


def french(text):
    text = re.sub(r"(?<=[A-Za-zÀ-ſ])'(?=[A-Za-zÀ-ſ{])", "’", text)
    text = re.sub(r"(?<=\S) ([:;?!])", NBSP + r"\1", text)
    text = re.sub(r"(?<=[\d}]) %", NBSP + "%", text)
    return text


def only_once(texts):
    """Stops, writing nothing, if a new English string already lives in another English set: that would be the same sentence under a second id, and the
    two then drift apart (that is how s1150/fx157 and s3273/fxpr1 happened). Texts this file already carries are its own and are not checked."""
    own_path = here / "gui-en.json"
    own = set(json.loads(own_path.read_text(encoding="utf-8")).values()) if own_path.exists() else set()
    elsewhere = {}
    main = here / "en.json"
    for other in sorted({*here.glob("*-en.json"), *([main] if main.exists() else [])}):
        if other.name == "gui-en.json":
            continue
        for key, value in json.loads(other.read_text(encoding="utf-8")).items():
            elsewhere.setdefault(value, f"{other.name}:{key}")
    for text in texts:
        if text not in own and text in elsewhere:
            raise SystemExit(f"gui-en.json: {text!r} already lives in {elsewhere[text]}. One id per text: use that id instead of a second one.")


only_once(entry["en"] for entry in S)


for lang in LANGS:
    data = {}
    for i, entry in enumerate(S):
        text = entry[lang]
        assert sorted(re.findall(r"\{\d+\}", entry["en"])) == sorted(re.findall(r"\{\d+\}", text)), (lang, entry["en"], text)
        data[f"gf{i + 1:02d}"] = french(text) if lang == "fr" else text
    with (here / f"gui-{lang}.json").open("w", encoding="utf-8", newline="\n") as handle:
        handle.write(json.dumps(data, ensure_ascii=False, indent=1) + "\n")
print("written", len(S), "strings in", len(LANGS), "languages")
