import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import ts from 'typescript';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const source=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
const require=createRequire(import.meta.url);
const exports={};
new Function('exports','require',ts.transpileModule(source('components/JourneyMetrics.tsx'),{
  compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}
}).outputText)(exports,require);
const {summarizeJourney,compactJourneyDates,default:JourneyMetrics}=exports;
const outbound={distanceKm:600,drivingSeconds:28800,departure:'2026-12-26T06:30:00Z',arrival:'2026-12-26T16:30:00Z'};
const inbound={distanceKm:673,drivingSeconds:29940,departure:'2026-12-28T06:30:00Z',arrival:'2026-12-29T07:24:00Z'};
test('full-trip metric uses sum of distances and weighted driving time, excluding all non-driving time',()=>{
  const result=summarizeJourney([outbound,inbound]);
  assert.equal(result.distanceKm,1273);assert.equal(result.drivingSeconds,58740);
  assert.equal(Math.round(result.averageSpeed),78);
  assert.equal(result.elapsedSeconds,(72*60+54)*60);
  assert.equal(result.dates,'26–29 Dec 2026');
  const unequal=summarizeJourney([{...outbound,distanceKm:100,drivingSeconds:3600},{...inbound,distanceKm:100,drivingSeconds:10800}]);
  assert.equal(unequal.averageSpeed,50); // not the mean of 100 and 33.33
});
test('outbound, return and one-way metrics use their own distances, durations and dates',()=>{
  const a=summarizeJourney([outbound]),b=summarizeJourney([inbound]);
  assert.equal(a.distanceKm,600);assert.equal(a.drivingSeconds,28800);assert.equal(a.averageSpeed,75);
  assert.equal(a.elapsedSeconds,36000);assert.equal(a.dates,'26 Dec 2026');
  assert.equal(b.distanceKm,673);assert.equal(b.drivingSeconds,29940);
  assert.equal(b.elapsedSeconds,89640);assert.equal(b.dates,'28–29 Dec 2026');
});
test('compact dates use IST and retain the month and year at boundaries',()=>{
  assert.equal(compactJourneyDates('2026-12-25T19:00:00Z','2026-12-26T12:00:00Z'),'26 Dec 2026');
  assert.equal(compactJourneyDates('2026-11-30T00:00:00Z','2026-12-01T00:00:00Z'),'30 Nov – 1 Dec 2026');
  assert.equal(compactJourneyDates('2026-12-31T00:00:00Z','2027-01-01T00:00:00Z'),'31 Dec 2026 – 1 Jan 2027');
  assert.equal(compactJourneyDates('invalid','2027-01-01T00:00:00Z'),'—');
});
test('zero or invalid driving time cannot produce an invalid speed; no route yields no summary',()=>{
  assert.equal(summarizeJourney([]),null);
  for(const drivingSeconds of [0,-1,NaN,Infinity])assert.equal(summarizeJourney([{...outbound,drivingSeconds}]).averageSpeed,null);
  const markup=renderToStaticMarkup(createElement(JourneyMetrics,{routes:[{...outbound,drivingSeconds:0}],fullJourney:false}));
  assert.doesNotMatch(markup,/Infinity|NaN/);assert.match(markup,/Est. average driving speed<\/dt><dd>—/);
});
test('rendered summary presents exactly four metrics and clearly identifies estimated speed and elapsed trip time',()=>{
  const full=renderToStaticMarkup(createElement(JourneyMetrics,{routes:[outbound,inbound],fullJourney:true}));
  assert.equal((full.match(/<dt>/g)||[]).length,4);
  for(const expected of ['1273.0 km','16h 19m','78 km/h','72h 54m','26–29 Dec 2026','incl. destination stay','not a recommended driving speed','Suggested breaks are not included'])assert.ok(full.includes(expected),expected);
  const one=renderToStaticMarkup(createElement(JourneyMetrics,{routes:[outbound],fullJourney:false}));
  assert.match(one,/600.0 km/);assert.match(one,/Journey duration incl. planned stops/);
  assert.doesNotMatch(one,/Round-trip distance|destination stay/);
});
test('journey result orders summary, smart stops, weather controls, one map, legends and itinerary; warnings remain outside diagnostics',()=>{
  const page=source('app/page.tsx'),result=page.slice(page.indexOf('id="journey-result"'),page.indexOf('tab === "discover" && !city'));
  const sequence=['<JourneyMetrics routes={selectedRoutes}', 'className="journey-direction"', '<StopRecommendations journey=', 'className="journey-weather-controls"', 'className="journey-forecast-mobile"', 'Forecast last checked:', 'outside the forecast window', 'Some forecasts are unavailable', 'className="place-layout journey-layout"', '<MapView latitude=', 'className="journey-map-legends"', 'className="journey-weather-legend"', 'className="place-list" key={journeyDirection}'];
  let previous=-1;for(const part of sequence){const i=result.indexOf(part);assert.ok(i>previous,part);previous=i;}
  assert.equal((result.match(/<MapView /g)||[]).length,1);
  assert.match(result,/weatherSamples=\{showJourneyWeather\?/);
  assert.match(result,/setWeatherRetry\(n=>n\+1\)/);
  assert.match(result,/selected journey · .*trip forecasts available/);
  assert.match(result,/onSelectEvent=\{id=>\{setSelectedEvent\(id\);requestAnimationFrame/);
  assert.match(result,/role="status">⚠/);
  assert.match(result,/className="journey-notice journey-forecast-desktop"/);
  assert.match(source('components/StopRecommendations.tsx'),/return <details className="smart-stops">/);
});
test('CSS preserves the desktop columns, uses map-first mobile order and removes nested scrolling only for journey results',()=>{
  const css=source('app/globals.css'),patch=css.slice(css.indexOf('/* V4.4.6'));
  assert.match(patch,/grid-template-areas: "itinerary map" "legend legend"/);
  assert.match(patch,/grid-template-columns: repeat\(4, minmax\(0, 1fr\)\)/);
  const mobile=patch.slice(patch.indexOf('@media (max-width: 900px)'));
  assert.match(mobile,/grid-template-columns: repeat\(2, minmax\(0, 1fr\)\)/);
  assert.match(mobile,/grid-template-areas: "map" "legend" "itinerary"/);
  assert.match(mobile,/\.journey-layout > \.place-list\s*\{[^}]*max-height: none;[^}]*overflow: visible;/);
  assert.doesNotMatch(mobile,/\n  \.place-layout > \.place-list/);
  assert.match(mobile,/\.journey-forecast-desktop\s*\{ display: none; \}/);
  assert.match(mobile,/\.journey-forecast-mobile\s*\{ display: block;/);
});
