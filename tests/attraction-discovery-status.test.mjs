// Run from project root: node --test tests/attraction-discovery-status.test.mjs
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRequire } from 'node:module';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import ts from 'typescript';

const require = createRequire(import.meta.url);
const source = readFileSync(new URL('../components/AttractionDiscoveryStatus.tsx', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, { compilerOptions: {
  target: ts.ScriptTarget.ES2022,
  module: ts.ModuleKind.CommonJS,
  jsx: ts.JsxEmit.ReactJSX,
}}).outputText;
const exports = {};
new Function('exports','require',compiled)(exports,require);
const Status = exports.default;
const render = (discovery, count=0, loading=false, progress=null, showComplete=false) => renderToStaticMarkup(
  createElement(Status,{discovery,count,loading,progress,showComplete,onRefresh:()=>{}})
);
test('initial request starts at zero',()=>{
  const html=render('pending',0,true);
  assert.match(html,/Checking nearby attractions/);
  assert.match(html,/aria-valuenow="0"/);
  assert.match(html,/width:0%/);
});
test('completed stage values fill from left to right, with a percentage',()=>{
  for(const progress of [0,33,67]){
    const html=render('pending',0,false,progress);
    assert.match(html,new RegExp('aria-valuenow="'+progress+'"'));
    assert.ok(html.includes('width:'+progress+'%'));
    assert.ok(html.includes('>'+progress+'%<'));
    assert.match(html,/every 30 seconds/);
  }
});
test('partial results remain reflected in the message',()=>{
  assert.match(render('pending',1,false,33),/1 place found/);
  assert.match(render('pending',25,false,67),/25 places found/);
});
test('completion shows a full bar then the banner can disappear',()=>{
  const html=render('complete',25,false,100,true);
  assert.match(html,/Discovery complete/);
  assert.match(html,/aria-valuenow="100"/);
  assert.match(html,/width:100%/);
  assert.equal(render('complete',25,false,100,false),'');
});
test('cached completion and unsupported discovery have no persistent progress bar',()=>{
  assert.equal(render('complete',25,false,100),'');
  assert.equal(render('unsupported'),'');
});
test('paused and delayed states preserve known progress with manual refresh',()=>{
  for(const state of ['waiting','delayed']){
    const html=render(state,1,false,67);
    assert.match(html,/Check for updates/);
    assert.match(html,/type="button"/);
    assert.match(html,/aria-valuenow="67"/);
  }
});
test('unknown stage status is not represented as a fake progress bar',()=>{
  assert.match(render('pending'),/Stage progress is temporarily unavailable/);
  assert.doesNotMatch(render('pending'),/role="progressbar"/);
  assert.doesNotMatch(render('delayed'),/role="progressbar"/);
});
