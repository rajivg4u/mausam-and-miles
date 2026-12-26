import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';

const source = p => readFileSync(new URL('../'+p, import.meta.url),'utf8');
const { outputText } = ts.transpileModule(source('lib/recommendations.ts'), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS }
});
const exports = {};
new Function('exports',outputText)(exports);
const { getRecommendations } = exports;
function activity(temperature,rainProbability) {
  const weather = {current:{temperature:24},hourly:[{temperature,rainProbability}]};
  return getRecommendations(weather);
}
const types = recommendations => recommendations.map(item=>item.type);

test('pleasant upcoming forecast prioritises outdoor, family, then indoor activities',()=>{
  assert.deepEqual(types(activity(25,0)),['outdoor','family','indoor']);
});
test('rain risk prioritises indoor and family activities; outdoor carries actionable advice',()=>{
  const items=activity(36,70);
  assert.deepEqual(types(items),['indoor','family','outdoor']);
  assert.match(items[2].description,/rainfall and road conditions/);
});
test('very hot upcoming forecast prioritises indoor, sheltered family, then conditional outdoor',()=>{
  const items=activity(36,0);
  assert.deepEqual(types(items),['indoor','family','outdoor']);
  assert.match(items[1].description,/shaded or indoor/);
  assert.match(items[2].description,/cooler period.*when conditions permit/);
});
test('unknown rain or missing hourly forecast does not imply assured outdoor suitability',()=>{
  for(const items of [activity(25,null),getRecommendations({current:{temperature:24},hourly:[]})]){
    assert.deepEqual(types(items),['indoor','family','outdoor']);
    assert.match(items[2].description,/Check the forecast/);
  }
});
test('cards preserve recommendation sequence and omit redundant suitability labels and reserved paragraph height',()=>{
  const page=source('app/page.tsx'),css=source('app/globals.css');
  assert.match(page,/recommendations\.map\(\(item\)/);
  assert.doesNotMatch(page,/item\.suitability/);
  assert.doesNotMatch(css,/\.recommendation-card strong/);
  const rule=css.match(/\.recommendation-card p\s*\{([^}]+)\}/)[1];
  assert.doesNotMatch(rule,/min-height/);
  for(const [temp,rain] of [[25,0],[24,60],[36,0],[25,null]]){
    assert.ok(activity(temp,rain).every(item=>!Object.hasOwn(item,'suitability')));
  }
});
