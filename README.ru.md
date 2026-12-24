<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="apps/host/public/brand/nostroma-lockup-dark.svg">
    <img src="apps/host/public/brand/nostroma-lockup-light.svg" alt="Nostroma" width="340">
  </picture>
</p>

<h3 align="center">Три семейства Qwen на компьютере, который у вас уже есть.</h3>
<p align="center">Qwen3.8-Flash-Next, Qwen3.6-35B-A3B и Qwen4-35B-A3B — для настольного приложения, Терминала и ваших инструментов программирования. Приложение для Android использует их только удалённо с подключённого компьютера и запускает на телефоне только небольшие модели.</p>

<p align="center">
  <a href="#what-it-is">Что это</a> · <a href="#models">Модели</a> · <a href="#install"><b>Установка</b></a> ·
  <a href="#hardware">Оборудование</a> · <a href="#after-it-starts">После запуска</a> · <a href="#help">Помощь</a>
</p>

<p align="center">
  <a href="https://github.com/earenbaz80/Nostroma/releases/latest"><img src="https://img.shields.io/github/v/release/earenbaz80/Nostroma?include_prereleases&label=download&color=0ab887" alt="Скачать Nostroma"></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/earenbaz80/Nostroma" alt="Лицензия MIT"></a>
</p>

<p align="center"><sub><a href="README.md">English</a> · <a href="README.zh-CN.md">简体中文</a> · <a href="README.ja.md">日本語</a> · <a href="README.de.md">Deutsch</a> · <a href="README.fr.md">Français</a> · <a href="README.es.md">Español</a> · <b>Русский</b> · <a href="README.pt-BR.md">Português</a> · <a href="README.ko.md">한국어</a></sub></p>

<p align="center"><a href="https://earenbaz80.github.io/Nostroma/"><b>https://earenbaz80.github.io/Nostroma/</b></a></p>

<a id="what-it-is"></a>

## Что это

Nostroma запускает большую модель Qwen на вашем собственном компьютере. Три семейства моделей, один движок для них и три способа использования: приложение, Терминал и API. Лицензия MIT, без учётной записи и без оплаты за токены. Отвечает на `127.0.0.1`, пока вы не попросите большего.

| Часть | Что вы получаете |
| --- | --- |
| **Приложение** | Окно с чатом, вашими файлами и живым предпросмотром рядом. Один установщик для вашей системы, без терминала. [Руководство по настольному приложению](docs/APP.md) описывает все возможности. |
| **Терминал** | Команда `nostroma`: устанавливает модель, запускает её и следит за её работой. Скрипты и агенты используют эту часть. |
| **Движок** | Сборки движка модели для CUDA, HIP, SYCL и Metal, а также сервер, поддерживающий API OpenAI и Anthropic. |
| **Приложение для Android** | Приложение для телефона с двумя режимами: использовать большую модель и чаты подключённого компьютера в режиме Remote или запускать небольшие модели прямо на телефоне в режиме «Этот телефон». Настольные модели не запускаются локально на телефоне. См. [руководство по приложению для Android](docs/ANDROID.md). |

В настольное приложение входит **Nono** — маленький спутник рядом с полем ввода, который следит за чатом и даёт по одному совету за раз. Он описан в [docs/NONO.md](docs/NONO.md).

Модель — это смесь экспертов: для каждого токена работают лишь несколько экспертов. Движок держит активных экспертов в памяти, а остальных читает с диска, поэтому набор весов объёмом 37,6 ГБ работает на одной видеокарте. Приложение и сервер работают на одной машине.

<a id="models"></a>

## Модели

Три семейства, один движок. Эта страница описывает Qwen3.8-Flash-Next; у Qwen3.6-35B-A3B и Qwen4-35B-A3B есть свои руководства: [QWEN36](docs/QWEN36.md), [QWEN4](docs/QWEN4.md), а все пакеты собраны в [MODELS](docs/MODELS.md).

<img src="docs/media/models/qwen.svg" width="22" alt="" align="middle"> &nbsp;**Qwen3.8-Flash-Next** — основная модель. Цифры — это суммарный объём весов в ОЗУ и видеопамяти; оставьте память для системы и других программ.

| Размер | ОЗУ + видеопамять | Скорость | Качество |
| --- | ---: | --- | --- |
| Q2_0 | 37.6 GB | самая быстрая | хорошее |
| IQ2_XS | 39.2 GB | быстрая | лучше |
| IQ3_XXS | 47.0 GB | медленнее | очень хорошее |
| IQ3_S | 54.8 GB | самая медленная | лучшее; не уступает полной модели в опубликованных тестах |

### Измеренная скорость

Скорость самого движка на одной RTX 5070; на других картах и процессорах она отличается. Полные условия измерений и результаты для всех длин контекста — в разделе
[«Измеренная скорость»](docs/DETAILS.md#speed-measured).

<!-- speed:readme:begin -->
| Размер | Чтение промпта 32K (токенов/с) | Чтение промпта 128K (токенов/с) | Генерация короткого ответа (токенов/с) | Генерация при 128K (токенов/с) |
| --- | ---: | ---: | ---: | ---: |
| Q2_0 | 2,171 | 2,107 | 87.3 | 73.7 |
| IQ2_XS | 2,092 | 1,752 | 79.6 | 62.7 |
| IQ3_XXS | 1,745 | 1,602 | 61.9 | 49.0 |
| IQ3_S | 1,624 | 1,443 | 52.4 | 45.5 |
| Coder | 2,177 | 2,208 | 58.9 | 43.0 |
<!-- speed:readme:end -->

**Кто публикует файлы.** Сначала ISTA-DASLab, затем Unsloth, затем остальные. При малом объёме памяти установка может
заранее выбрать другой размер, поэтому прочитайте план, прежде чем согласиться.

| Провайдер | Варианты |
| --- | --- |
| **ISTA-DASLab · рекомендуется** | Q2_0, IQ2_XS, IQ3_XXS, IQ3_S. [Coder: IQ1_M](docs/MODELS.md#coder), около 32 GB, для кода. |
| **Unsloth** | UD-IQ4_XS, UD-Q4_K_XL, UD-Q5_K_XL, UD-Q6_K_XL, Q8_0; от 72 до 136 GB, когда все эксперты в ОЗУ. |
| **Gyro · agentionai** | [Gyro-S, Gyro-M](https://huggingface.co/agentionai/Qwen3.8-Flash-Next-Gyro-GGUF). Использует меньше памяти и работает медленнее. |
| **Другие варианты** | [Swift 1.5](docs/MODELS.md#swift-15), [NVFP4](docs/NVFP4.md), [OrcaRouter](docs/ORCA.md) |

[Сравнить размеры, память и совместимость](docs/MODELS.md) · [Выбрать по памяти](docs/MODELS.md#pick-by-memory)

<img src="docs/media/models/qwen.svg" width="22" alt="" align="middle"> &nbsp;**Qwen3.6-35B-A3B** доступна в виде пакетов UD-Q4_K_XL,
UD-Q6_K_XL и Q8_0 от Unsloth — это документированные пакеты для этой модели. [Руководство по модели](docs/QWEN36.md).

**Qwen4-35B-A3B** — третье семейство. Первое измерение в Windows с NVIDIA RTX 5060 Ti 16 ГБ и 64 ГБ ОЗУ: только текст, без чернового слоя и контекстом до 128K. [Руководство по модели](docs/QWEN4.md).

<a id="install"></a>

## Установка

### Настольное приложение

**[Скачать Nostroma для Windows или Linux →](https://github.com/earenbaz80/Nostroma/releases/latest)**

<sub>`Nostroma-0.2.17-windows-x64-setup.exe` · `Nostroma-0.2.17-linux-x86_64.AppImage`</sub>

Установите приложение, выберите модель и начните общаться. В установщике нет движка: при первом запуске приложение
скачивает подходящий движок для вашей видеокарты. [Помощь с установщиком](docs/INSTALL.md#the-app) · [Руководство по настольному приложению](docs/APP.md) · [Nono](docs/NONO.md) · [Приложение для Android](docs/ANDROID.md)

<p align="center">
  <img src="docs/media/app-chat.png" width="900" alt="Приложение Nostroma после установки: список чатов слева, новый диалог с первыми шагами посередине и поле сообщения внизу">
  <br><sub>Приложение до выбора модели.</sub>
</p>

### Приложение «Терминал»

Предпочитаете терминал? Установите Терминал и запустите **`nostroma launch`**. **`nostroma launch --plan`** показывает, какие действия будут выполнены, и ничего не меняет.

**Linux**

```sh
curl -fsSL --connect-timeout 15 --max-time 120 https://github.com/earenbaz80/Nostroma/releases/latest/download/install.sh -o install.sh && sh install.sh
```

**Windows PowerShell** (затем откройте новый терминал)

```powershell
irm -TimeoutSec 120 https://github.com/earenbaz80/Nostroma/releases/latest/download/install.ps1 | iex
```

Nostroma 0.2.17 опубликована на GitHub как последний релиз, поэтому `releases/latest` её выдаёт. Чтобы закрепить
эту версию, замените `latest` на `download/v0.2.17` в обеих командах.

```sh
nostroma launch
```

Следуйте подсказкам, чтобы скачать и запустить модель. С параметром **`--yes --no-tui`** команда ничего не спрашивает,
запускает сервер, выводит адрес и возвращает управление. [Руководство по терминалу](docs/TERMINAL_LAUNCH.md)

[Сборка из исходников](docs/SOURCE_INSTALL.md) · [Docker](docs/DOCKER.md) · [Полное руководство по установке](docs/INSTALL.md)

<a id="what-you-need"></a>
<a id="hardware"></a>

## Оборудование

Приложение скачивает движок при первом запуске, и `nostroma launch` делает то же самое для Терминала; в обоих случаях он
выбирается под обнаруженную видеокарту. В каждом руководстве указано, что требуется для этого бэкенда.

| Поддерживаемое оборудование | Руководство |
| --- | --- |
| **NVIDIA GeForce RTX серии 20 / 30 / 40 / 50** | [Установка NVIDIA](docs/INSTALL.md#what-you-need) |
| **AMD Radeon RX 7700 XT / 7800 XT / 7900 XT · XTX, RX 9060 XT, RX 9070 / 9070 XT, AI PRO R9700** | [Установка AMD](docs/AMD_HIP.md) |
| **AMD Radeon RX 6700 XT / 6800 / 6900 · экспериментально** | [Установка RX 6000](docs/AMD_HIP.md#rdna2-gfx1030) |
| **Intel Arc · Linux** | [Установка Intel](docs/INTEL_ARC.md) |
| **AMD Ryzen AI Max · Strix Halo** | [Установка Strix Halo](docs/STRIX_HALO.md) |
| **NVIDIA DGX Spark · Linux · Терминал** | [Установка DGX Spark](docs/DGX_SPARK_LINUX.md) |

<a id="after-it-starts"></a>

## После запуска

Сервер отвечает на `http://127.0.0.1:8080/v1` через API OpenAI и Anthropic, поэтому программа, которую вы уже используете,
может обращаться к нему с любым API-ключом.

- **`nostroma launch --status`** показывает, что сейчас запущено.
- **`nostroma launch --stop`** останавливает то, что запустил `launch`.
- **`nostroma launch --show-key`** выводит API-ключ, если он был создан.
- **`nostroma launch --vision on`** позволяет модели читать изображения на видеокарте или на процессоре.

<a id="using-it"></a>

## Инструменты

**Claude Code · Codex CLI · OpenCode · oh-my-pi · pi.dev · Hermes Agent · OpenClaw**, а также любая другая программа,
работающая с API OpenAI или Anthropic.

Запустите **`nostroma connect`**, чтобы увидеть настройку для вашего инструмента. **`nostroma connect <app> --check`**
отправляет один промпт и один вызов инструмента так же, как это делает само приложение.
[Руководство по подключению](docs/TERMINAL_LAUNCH.md#connect-your-apps-nostroma-connect)

<a id="how-does-it-work"></a>
<a id="help"></a>

## Помощь

**Что-то не работает:** [Устранение неполадок](docs/TROUBLESHOOTING.md) · [Сообщить об ошибке](https://github.com/earenbaz80/Nostroma/issues/new/choose)

**Цифры:** [измеренная скорость](docs/DETAILS.md#speed-measured) · [замеры сообщества](docs/COMMUNITY_BENCHMARKS.md) · [как это работает](docs/HOW_IT_WORKS.md)

**Участие:** [CONTRIBUTING.md](CONTRIBUTING.md) · [благодарности и лицензии моделей](docs/HOW_IT_WORKS.md#credits) · [конфиденциальность](docs/SAFETY.md) · [лицензия MIT](LICENSE)

<sub>Все руководства: [docs](docs) · Для инструментов ИИ и автоматических читателей: <a href="AGENTS.md">техническая справка</a> · <a href="docs/AI_SETUP.md">инструкции по установке</a>.</sub>
