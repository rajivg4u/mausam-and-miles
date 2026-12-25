// Render the real shared desktop/mobile navigation and verify page integration.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import ts from 'typescript';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const source = path => readFileSync(new URL('../'+path, import.meta.url),'utf8');
const require = createRequire(import.meta.url);
const output = ts.transpileModule(source('components/AppNavigation.tsx'), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX }
}).outputText;
const exports = {};
new Function('exports','require',output)(exports,require);
const Navigation = exports.default;
const labels = ["Discover","Plan a Journey","Saved Places"];
const ids = ["discover","journey","saved"];

for(const layout of ['desktop','mobile']){
  test(layout+' presents exactly the three approved navigation destinations',()=>{
    for(const active of ids){
      const html=renderToStaticMarkup(React.createElement(Navigation,{active,layout,onNavigate(){}}));
      assert.match(html,new RegExp(layout+'-nav app-navigation'));
      assert.deepEqual([...html.matchAll(/<span>([^<]*)<\/span>/g)].map(m=>m[1]),labels);
      assert.equal([...html.matchAll(/<button\b/g)].length,3);
      assert.equal([...html.matchAll(/aria-current="page"/g)].length,1);
      assert.equal([...html.matchAll(/<svg\b/g)].length,3);
      const activeButton=html.match(/<button[^>]*aria-current="page"[\s\S]*?<\/button>/)[0];
      assert.ok(activeButton.includes('<span>'+labels[ids.indexOf(active)]+'</span>'));
      assert.doesNotMatch(html,/Trip planner|Budget/i);
    }
  });
  test(layout+' routes each click to the same three app states',()=>{
    const clicked=[];
    const node=Navigation({active:'discover',layout,onNavigate:tab=>clicked.push(tab)});
    const buttons=node.props.children;
    assert.equal(buttons.length,3);
    buttons.forEach(button=>button.props.onClick());
    assert.deepEqual(clicked,ids);
  });
}

test('single page state drives both nav layouts and no competing budget or search mode',()=>{
  const page=source('app/page.tsx');
  assert.match(page,/useState<AppTab>\("discover"\)/);
  assert.equal([...page.matchAll(/<AppNavigation active=\{tab\} onNavigate=\{openTab\} layout="(?:desktop|mobile)" \/>/g)].length,2);
  assert.match(page,/const openTab = \(next: AppTab\) => \{\s*if \(!requireLogin\(\) \|\| tab === next\) return;/);
  assert.match(page,/setJourneyResult\(null\);\s*setTab\(next\);/);
  assert.doesNotMatch(page,/heroMode|setHeroMode|journey-mode|tab === "planner"|totalBudget|entryBudget|Trip planner|estimate costs/);
});

test('Discover alone requests location and shows Explore, Journey alone shows its form and results, Saved has no hero',()=>{
  const page=source('app/page.tsx');
  assert.match(page,/useExploreCitySearch\(authReady && isAuthenticated && tab === "discover"\)/);
  assert.match(page,/useExploreLocation\(\s*authReady && isAuthenticated \? accountId : null,\s*tab === "discover"/);
  assert.match(page,/\{\(!isAuthenticated \|\| tab !== "saved"\) && <section className=/);
  assert.match(page,/\{\(!isAuthenticated \|\| tab === "discover"\) && <>/);
  assert.match(page,/\{tab === "journey" && isAuthenticated \? <JourneyPlanner[^>]*initialOrigin=\{city\}/);
  assert.match(page,/authReady && isAuthenticated && tab === "journey" && <section id="journey-result"/);
  assert.match(page,/authReady && isAuthenticated && tab === "discover" && city && \(/);
  assert.match(page,/authReady && isAuthenticated && tab === "saved" && \(/);
});

test('unused budget input is deferred without changing the journey API schema',()=>{
  const planner=source('components/JourneyPlanner.tsx');
  assert.doesNotMatch(planner,/setBudget|Budget \(₹\)|value=\{budget\}/);
  assert.match(planner,/forecast,budget:null,maxDrivingHours/);
  assert.match(planner,/fetch\('\/api\/journey\/route'/);
  assert.match(source('lib/journey-types.ts'),/budget: number \| null/);
});
