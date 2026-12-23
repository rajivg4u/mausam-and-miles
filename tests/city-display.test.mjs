// Display-only city naming, without changing provider coordinates or source metadata.
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import ts from 'typescript';

const source = readFileSync(new URL('../lib/city-display.ts', import.meta.url), 'utf8');
const exports = {};
new Function('exports', 'require', ts.transpileModule(source, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
}).outputText)(exports, () => { throw Error('Unexpected runtime import'); });
const { toDisplayCity } = exports;
const sample = { country: 'India', state: 'Andhra Pradesh', latitude: 15.90422, longitude: 80.46743 };

test('common Indian transliterations display without Latin accents and retain provider spelling and coordinates', () => {
  for (const [original, display] of [['Bāpatla','Bapatla'], ['Kāvali','Kavali'], ['Guntūr','Guntur'], ['Tenāli','Tenali'], ['Ba\u0304patla','Bapatla'], ['Tirupati','Tirupati']]) {
    const city = Object.freeze({ ...sample, name: original });
    const shown = toDisplayCity(city);
    assert.equal(shown.name, display);
    assert.equal(shown.latitude, city.latitude);
    assert.equal(shown.longitude, city.longitude);
    assert.equal(shown.country, 'India');
    assert.equal(shown.sourceName, original === display ? undefined : original);
    assert.equal(city.name, original, 'provider object remains untouched');
    assert.deepEqual(toDisplayCity(shown), shown, 'normalisation is idempotent');
  }
});

test('Indian state transliteration is normalised independently and native scripts are preserved', () => {
  const original = { ...sample, name: 'బాపట్ల', state: 'Āndhra Pradesh' };
  assert.deepEqual(toDisplayCity(original), { ...original, state: 'Andhra Pradesh', sourceState: 'Āndhra Pradesh' });
  const native = { ...sample, name: 'बापटला', state: 'आंध्र प्रदेश' };
  assert.deepEqual(toDisplayCity(native), native);
  const mixed = { ...sample, name: 'Bāpatla (బాపట్ల)' };
  assert.equal(toDisplayCity(mixed).name, 'Bapatla (బాపట్ల)');
});

test('UK, other international and unknown-country spellings are unchanged', () => {
  for (const [country, name] of [['United Kingdom','Ynys Môn'], ['France','Saint-Étienne'], ['', 'Bāpatla']]) {
    const city = { ...sample, name, country };
    assert.equal(toDisplayCity(city), city);
  }
});
