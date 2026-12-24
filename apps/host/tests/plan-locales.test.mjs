/** The download plan texts in every interface language, through the existing catalogue system (src/locales/plan-<lang>.json). */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { build } from 'esbuild';

const root = resolve(import.meta.dirname, '..');
const read = path => readFileSync(resolve(root, path), 'utf8');
const json = path => JSON.parse(read(path));
const languages = ['en', 'zh', 'ja', 'de', 'es', 'ru', 'pt', 'ko', 'fr'];
const translated = ['zh', 'ja', 'de', 'es', 'ru', 'pt', 'ko', 'fr'];
const plan = Object.fromEntries(languages.map(language => [language, json(`src/locales/plan-${language}.json`)]));
const base = Object.fromEntries(languages.map(language => [language, language === 'en' ? json('src/locales/en.json') : json(`src/locales/${language}.json`)]));

const compiled = await build({
  stdin: { contents: "export * from './src/lib/i18n'; export * from './src/lib/native-plan-text';", resolveDir: root, loader: 'ts' },
  bundle: true, write: false, platform: 'node', format: 'esm', loader: { '.json': 'json' },
});
const lib = await import(`data:text/javascript;base64,${Buffer.from(compiled.outputFiles[0].text).toString('base64')}`);
const { loadCatalog, trIn, evictionQuestionText, keptRefusalText, planDiskShortText, planSpaceWarningText, planTakesText } = lib;
for (const language of translated) await loadCatalog(language);

test('the plan catalog has the same keys, placeholders and translations in all nine languages', () => {
  const slots = text => [...String(text).matchAll(/\{\d+\}/g)].map(match => match[0]).sort();
  for (const language of languages) {
    assert.deepEqual(Object.keys(plan[language]), Object.keys(plan.en), `${language}: same keys as English`);
    for (const [id, text] of Object.entries(plan[language])) {
      assert.equal(typeof text, 'string', `${language}:${id}`);
      assert.ok(text.trim(), `${language}:${id} is not empty`);
      assert.deepEqual(slots(text), slots(plan.en[id]), `${language}:${id} keeps the slots`);
    }
    if (language !== 'en') assert.notDeepEqual(Object.values(plan[language]), Object.values(plan.en), `${language}: the plan is translated`);
  }
});

test('the plan templates are wired into each language catalogue and trIn answers them', () => {
  for (const language of translated) {
    assert.equal(trIn(language, 'about {0} minutes', [4]), plan[language].pl06.replace('{0}', '4'), language);
    assert.notEqual(trIn(language, 'about {0} minutes', [4]), 'about {0} minutes', `${language}: the template is translated`);
  }
  assert.equal(trIn('en', 'about {0} minutes', [4]), 'about 4 minutes', 'English keeps the source template');
});

const eviction = {
  question: 'Preparing this model needs the memory of Qwen4 35B A3B. Stopping it frees 27.7 GB of memory, and loading it again takes about 2 minutes. Continue?',
  models: [{ label: 'Qwen4 35B A3B', gb: 27.72, seconds: 120, why: 'memory' }],
};
const evictionExpected = {
  es: 'Preparar este modelo necesita la memoria de Qwen4 35B A3B. Detenerlo libera 27.7 GB de memoria, y volver a cargarlo tarda unos 2 minutos. ¿Continuar?',
  zh: '准备此模型需要 Qwen4 35B A3B 的内存。停止它会释放 27.7 GB 内存，再次加载需要 约 2 分钟。继续吗？',
  ja: 'このモデルを準備するには、Qwen4 35B A3B のメモリーが必要です。停止すると27.7 GB のメモリーが解放されます。再読み込みには約 2 分かかります。続けますか？',
  de: 'Bei der Vorbereitung dieses Modells wird der Arbeitsspeicher von Qwen4 35B A3B benötigt. Stoppen gibt 27.7 GB Arbeitsspeicher frei, und erneutes Laden dauert etwa 2 Minuten. Weiter?',
  ru: 'Чтобы подготовить эту модель, потребуется память Qwen4 35B A3B. Её остановка освободит 27.7 ГБ памяти, а повторная загрузка займёт около 2 минут. Продолжить?',
  pt: 'Preparar este modelo precisa da memória de Qwen4 35B A3B. Interrompê-lo libera 27.7 GB de memória, e recarregá-lo leva cerca de 2 minutos. Continuar?',
  ko: '이 모델을 준비하려면 다음이 필요합니다: Qwen4 35B A3B의 메모리. 중지하면 27.7 GB 메모리가 확보됩니다. 다시 불러오는 시간은 약 2분입니다. 계속할까요?',
  fr: 'Préparer ce modèle a besoin de la mémoire de Qwen4 35B A3B. L’arrêter libère 27.7 Go de mémoire, et le recharger prend environ 2 minutes. Continuer\u00a0?',
};
const baseLabel = language => base[language][Object.keys(base.en).find(id => base.en[id] === 'Unload after idle seconds')];
const disk = {
  model: 'IQ2_XS', disk_short: 'English disk message', disk_needed_gb: 76, disk_free_gb: 10, data_folder: 'C:/models',
  takes: 'about 20-90 minutes, mostly the download; the PC stays usable',
  older_models: [{ model: 'old-a', gb: 40 }, { model: 'old-b', gb: 20 }], frees_gb: 65, space_warning: 'English space warning',
};

for (const language of translated) {
  test(`the plan texts read naturally in ${language}`, () => {
    assert.equal(evictionQuestionText(eviction, language), evictionExpected[language], 'single stop with memory and reload time');
    assert.equal(evictionQuestionText({ ...eviction, models: [{ label: 'A model', gb: null, seconds: null, why: 'other' }] }, language) !== eviction.question, true,
      'the host sentence is rebuilt from the structured fields');
    assert.equal(evictionQuestionText({ ...eviction, models: [] }, language), eviction.question, 'no structured models keeps the host question');

    const two = evictionQuestionText({ question: 'English question', models: [
      { label: 'Qwen iq2_xs', gb: 3, seconds: 30, why: 'files' },
      { label: 'Qwen iq3_s', gb: 4, seconds: 60, why: 'memory' },
      { label: 'Qwen iq3_xxs', gb: 1, seconds: 50, why: 'files' },
    ] }, language);
    assert.notEqual(two, 'English question');
    for (const name of ['Qwen iq2_xs', 'Qwen iq3_s', 'Qwen iq3_xxs']) assert.ok(two.includes(name), `${language}: keeps ${name}`);
    assert.ok(two.includes('8.0') || two.includes('8,0'), `${language}: sums the memory`);
    assert.ok(two.includes(plan[language].pl01.replace('{0}', '').replace('{1}', '').trim()) || two.includes('、'), `${language}: joins its clauses and models with the catalogue words`);

    const singleWarning = planSpaceWarningText({ ...disk, older_models: [{ model: 'old', gb: 42.5 }] }, language);
    assert.notEqual(singleWarning, 'English space warning');
    assert.ok(singleWarning.includes('42.5') || singleWarning.includes('42,5'), `${language}: one older model keeps its size`);
    const manyWarning = planSpaceWarningText(disk, language);
    assert.notEqual(manyWarning, 'English space warning');
    assert.ok(manyWarning.includes('60.0') && manyWarning.includes('65.0'), `${language}: many older models keep their figures`);
    assert.ok(manyWarning.includes('2'), `${language}: names how many older models there are`);

    const takes = planTakesText(disk, language);
    assert.equal(takes, plan[language].pl20, `${language}: the download time uses its catalogue entry`);
    assert.notEqual(takes, disk.takes, `${language}: the download time is translated`);

    const short = planDiskShortText(disk, language);
    assert.notEqual(short, 'English disk message');
    for (const part of ['IQ2_XS', 'C:/models', '76', '10', 'D:\\Nostroma-data']) assert.ok(short.includes(part), `${language}: short disk keeps ${part}`);

    const refusal = keptRefusalText({ refusal: 'English refusal', labels: ['Qwen iq2_xs'] }, language);
    assert.notEqual(refusal, 'English refusal');
    assert.ok(refusal.includes('Qwen iq2_xs'), `${language}: names the kept model`);
    assert.ok(refusal.includes(baseLabel(language)), `${language}: names the settings row from the base catalogue`);
    const manyRefusal = keptRefusalText({ refusal: 'English refusal', labels: ['Qwen iq2_xs', 'Qwen iq3_s'] }, language);
    assert.notEqual(manyRefusal, 'English refusal');
    assert.ok(manyRefusal.includes('Qwen iq2_xs') && manyRefusal.includes('Qwen iq3_s'), `${language}: names both kept models`);
    assert.ok(manyRefusal.includes(baseLabel(language)), `${language}: plural refusal names the settings row too`);
  });
}

test('English and unknown languages keep the host plan sentences', () => {
  assert.equal(evictionQuestionText(eviction, 'en'), eviction.question);
  assert.equal(evictionQuestionText(eviction, 'it'), eviction.question);
  assert.equal(keptRefusalText({ refusal: 'English refusal', labels: ['Qwen iq2_xs'] }, 'en'), 'English refusal');
  assert.equal(planDiskShortText(disk, 'en'), 'English disk message');
  assert.equal(planSpaceWarningText(disk, 'en'), 'English space warning');
  assert.equal(planTakesText(disk, 'en'), disk.takes);
});
