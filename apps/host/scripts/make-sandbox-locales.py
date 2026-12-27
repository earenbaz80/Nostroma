"""Writes src/locales/sbx-<lang>.json: the strings of the Windows AppContainer toolchain cache in Settings > Storage.
Run from apps/host:  python scripts/make-sandbox-locales.py
Every entry names all nine languages; the keys are sbx01.. in the order of S. sbx-en.json is the English source.
Placeholders ({0}, {1}) must be kept in every language. A separate file keeps this work from colliding with the
other catalogs (the same reason pick-, tune-, tools-, fix-, gh-, ui-, engine-, df2-, upd-, r3-, pic-, gui-, sav-,
net-, workbench- and chat- exist)."""
import json
import re
from pathlib import Path

LANGS = ["en", "zh", "ja", "de", "es", "ru", "pt", "ko", "fr"]
S = []


def add(en, zh, ja, de, es, ru, pt, ko, fr):
    S.append(dict(en=en, zh=zh, ja=ja, de=de, es=es, ru=ru, pt=pt, ko=ko, fr=fr))


add("AppContainer toolchain cache",
    "AppContainer 工具链缓存",
    "AppContainer ツールチェーン キャッシュ",
    "AppContainer-Toolchain-Cache",
    "Caché de toolchains de AppContainer",
    "Кэш инструментов AppContainer",
    "Cache de ferramentas do AppContainer",
    "AppContainer 도구 체인 캐시",
    "Cache des outils AppContainer")
add("Node and Python copies that sandboxed commands use on this computer. Nostroma rebuilds them when needed.",
    "沙盒命令在这台电脑上使用的 Node 和 Python 副本。Nostroma 会在需要时重新生成它们。",
    "このコンピューターでサンドボックス化されたコマンドが使う Node と Python のコピーです。Nostroma は必要に応じて作り直します。",
    "Kopien von Node und Python, die isolierte Befehle auf diesem Computer nutzen. Nostroma erstellt sie bei Bedarf neu.",
    "Copias de Node y Python que usan los comandos aislados en esta computadora. Nostroma las vuelve a crear cuando hace falta.",
    "Копии Node и Python, которые используют изолированные команды на этом компьютере. Nostroma пересоздаёт их при необходимости.",
    "Cópias do Node e do Python usadas pelos comandos isolados neste computador. O Nostroma as recria quando necessário.",
    "이 컴퓨터에서 샌드박스 명령이 사용하는 Node 및 Python 사본입니다. Nostroma는 필요할 때 다시 만듭니다.",
    "Copies de Node et de Python utilisées par les commandes isolées sur cet ordinateur. Nostroma les recrée au besoin.")
add("Check cache",
    "检查缓存",
    "キャッシュを確認",
    "Cache prüfen",
    "Comprobar caché",
    "Проверить кэш",
    "Verificar cache",
    "캐시 확인",
    "Vérifier le cache")
add("Clear cache",
    "清除缓存",
    "キャッシュを削除",
    "Cache leeren",
    "Borrar caché",
    "Очистить кэш",
    "Limpar cache",
    "캐시 지우기",
    "Vider le cache")
add("Keep cache",
    "保留缓存",
    "キャッシュを残す",
    "Cache behalten",
    "Conservar caché",
    "Оставить кэш",
    "Manter cache",
    "캐시 유지",
    "Garder le cache")
add("Clearing…",
    "正在清除…",
    "削除しています…",
    "Wird geleert…",
    "Borrando…",
    "Очистка…",
    "A limpar…",
    "지우는 중…",
    "Suppression…")
add("No cache yet. It is created on the first sandboxed command.",
    "还没有缓存。首次运行沙盒命令时会创建缓存。",
    "キャッシュはまだありません。最初のサンドボックス コマンドで作成されます。",
    "Noch kein Cache. Er wird beim ersten isolierten Befehl erstellt.",
    "Aún no hay caché. Se crea con el primer comando aislado.",
    "Кэша ещё нет. Он создаётся при первой изолированной команде.",
    "Ainda não há cache. É criado no primeiro comando isolado.",
    "아직 캐시가 없습니다. 첫 샌드박스 명령에서 만들어집니다.",
    "Pas encore de cache. Il est créé à la première commande isolée.")
add("{0} MB in {1} files",
    "{0} MB，共 {1} 个文件",
    "{0} MB、{1} ファイル",
    "{0} MB in {1} Dateien",
    "{0} MB en {1} archivos",
    "{0} МБ в {1} файлах",
    "{0} MB em {1} arquivos",
    "{0} MB, 파일 {1}개",
    "{0} Mo dans {1} fichiers")
add("Clear the AppContainer toolchain cache?",
    "清除 AppContainer 工具链缓存？",
    "AppContainer ツールチェーン キャッシュを削除しますか？",
    "AppContainer-Toolchain-Cache leeren?",
    "¿Borrar el caché de toolchains de AppContainer?",
    "Очистить кэш инструментов AppContainer?",
    "Limpar o cache de ferramentas do AppContainer?",
    "AppContainer 도구 체인 캐시를 지울까요?",
    "Vider le cache des outils AppContainer ?")
add("This removes {0} MB in {1} files. Running agent commands must finish first, and the cache is rebuilt on the next sandboxed command. Your projects, chats and model files are not changed.",
    "这会删除 {0} MB，共 {1} 个文件。正在运行的代理命令必须先完成；缓存在下一次沙盒命令时会重新生成。你的项目、聊天和模型文件不会改变。",
    "{0} MB、{1} ファイルを削除します。実行中のエージェント コマンドを先に終わらせてください。キャッシュは次のサンドボックス コマンドで作り直されます。プロジェクト、チャット、モデル ファイルは変更されません。",
    "Dadurch werden {0} MB in {1} Dateien entfernt. Laufende Agent-Befehle müssen zuerst enden; der Cache wird beim nächsten isolierten Befehl neu erstellt. Ihre Projekte, Chats und Modelldateien bleiben unverändert.",
    "Esto borra {0} MB en {1} archivos. Los comandos del agente en curso deben terminar primero, y el caché se vuelve a crear con el siguiente comando aislado. Tus proyectos, chats y archivos de modelos no cambian.",
    "Это удалит {0} МБ в {1} файлах. Сначала должны завершиться запущенные команды агента; кэш пересоздаётся при следующей изолированной команде. Ваши проекты, чаты и файлы моделей не изменятся.",
    "Isto remove {0} MB em {1} arquivos. Os comandos do agente em curso têm de terminar primeiro, e o cache é recriado no próximo comando isolado. Os seus projetos, chats e arquivos de modelos não são alterados.",
    "{0} MB, 파일 {1}개를 삭제합니다. 실행 중인 에이전트 명령이 먼저 끝나야 하며, 캐시는 다음 샌드박스 명령에서 다시 만들어집니다. 프로젝트, 채팅, 모델 파일은 변경되지 않습니다.",
    "Cela supprime {0} Mo dans {1} fichiers. Les commandes d’agent en cours doivent d’abord se terminer, et le cache est recréé à la commande isolée suivante. Vos projets, chats et fichiers de modèles ne sont pas modifiés.")
add("Cache cleared. It is rebuilt on the next sandboxed command.",
    "缓存已清除。下一次沙盒命令时会重新生成。",
    "キャッシュを削除しました。次のサンドボックス コマンドで作り直されます。",
    "Cache geleert. Er wird beim nächsten isolierten Befehl neu erstellt.",
    "Caché borrado. Se vuelve a crear con el siguiente comando aislado.",
    "Кэш очищен. Он будет пересоздан при следующей изолированной команде.",
    "Cache limpo. É recriado no próximo comando isolado.",
    "캐시를 지웠습니다. 다음 샌드박스 명령에서 다시 만들어집니다.",
    "Cache vidé. Il est recréé à la commande isolée suivante.")
add("The sandbox cache is being prepared. Wait and try again.",
    "沙盒缓存正在准备中。请稍候再试。",
    "サンドボックス キャッシュを準備しています。少し待ってからもう一度お試しください。",
    "Der Sandbox-Cache wird gerade vorbereitet. Warten Sie und versuchen Sie es dann noch einmal.",
    "El caché del sandbox se está preparando. Espera y vuelve a intentarlo.",
    "Кэш песочницы сейчас готовится. Подождите и попробуйте снова.",
    "O cache da sandbox está a ser preparado. Aguarde e tente de novo.",
    "샌드박스 캐시를 준비하는 중입니다. 잠시 기다린 후 다시 시도하세요.",
    "Le cache du bac à sable est en cours de préparation. Attendez, puis réessayez.")
add("Close running agent commands and try again.",
    "请关闭正在运行的代理命令，然后重试。",
    "実行中のエージェント コマンドを終了してから、もう一度お試しください。",
    "Schließen Sie laufende Agent-Befehle und versuchen Sie es dann noch einmal.",
    "Cierra los comandos del agente en ejecución y vuelve a intentarlo.",
    "Закройте запущенные команды агента и попробуйте снова.",
    "Feche os comandos do agente em execução e tente de novo.",
    "실행 중인 에이전트 명령을 끝낸 다음 다시 시도하세요.",
    "Fermez les commandes d’agent en cours, puis réessayez.")
add("Could not clear the cache.",
    "无法清除缓存。",
    "キャッシュを削除できませんでした。",
    "Der Cache konnte nicht geleert werden.",
    "No se pudo borrar el caché.",
    "Не удалось очистить кэш.",
    "Não foi possível limpar o cache.",
    "캐시를 지우지 못했습니다.",
    "Impossible de vider le cache.")
add("Could not read the cache.",
    "无法读取缓存。",
    "キャッシュを読み取れませんでした。",
    "Der Cache konnte nicht gelesen werden.",
    "No se pudo leer el caché.",
    "Не удалось прочитать кэш.",
    "Não foi possível ler o cache.",
    "캐시를 읽지 못했습니다.",
    "Impossible de lire le cache.")

here = Path(__file__).resolve().parent.parent / "src" / "locales"
NBSP = " "


def french(text):
    text = re.sub(r"(?<=[A-Za-zÀ-ſ])'(?=[A-Za-zÀ-ſ{])", "’", text)
    text = re.sub(r"(?<=\S) ([:;?!])", NBSP + r"\1", text)
    return text


def only_once(texts):
    """Stops, writing nothing, if a new English string already lives in another English set: that would be the same sentence under a second id, and the
    two then drift apart (that is how s1150/fx157 and s3273/fxpr1 happened). Texts this file already carries are its own and are not checked."""
    own_path = here / "sbx-en.json"
    own = set(json.loads(own_path.read_text(encoding="utf-8")).values()) if own_path.exists() else set()
    elsewhere = {}
    main = here / "en.json"
    for other in sorted({*here.glob("*-en.json"), *([main] if main.exists() else [])}):
        if other.name == "sbx-en.json":
            continue
        for key, value in json.loads(other.read_text(encoding="utf-8")).items():
            elsewhere.setdefault(value, f"{other.name}:{key}")
    for text in texts:
        if text not in own and text in elsewhere:
            raise SystemExit(f"sbx-en.json: {text!r} already lives in {elsewhere[text]}. One id per text: use that id instead of a second one.")


only_once(entry["en"] for entry in S)


for lang in LANGS:
    data = {}
    for i, entry in enumerate(S):
        text = entry[lang]
        assert sorted(re.findall(r"\{\d+\}", entry["en"])) == sorted(re.findall(r"\{\d+\}", text)), (lang, entry["en"], text)
        data[f"sbx{i + 1:02d}"] = french(text) if lang == "fr" else text
    with (here / f"sbx-{lang}.json").open("w", encoding="utf-8", newline="\n") as handle:
        handle.write(json.dumps(data, ensure_ascii=False, indent=1) + "\n")
print("written", len(S), "strings in", len(LANGS), "languages")
