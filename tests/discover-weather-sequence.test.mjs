import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('Discover displays current weather, hourly, seven-day, activities, then nearby attractions in reading order',()=>{
  const page=readFileSync(new URL('../app/page.tsx',import.meta.url),'utf8');
  const headings=[
    '<h2>Weather overview</h2>',
    ': weatherCard}',
    '<HourlyConditions weather={rankingWeather} temperature={temperature} now={forecastNow}/>',
    '<h2>7-day forecast</h2>',
    '<h2>What should you do today?</h2>',
    '<h2>Nearby attractions</h2>'
  ];
  let previous=-1;
  for(const heading of headings){
    const position=page.indexOf(heading,previous+1);
    assert.ok(position>previous,'Discover content out of order or absent: '+heading);
    assert.equal(page.indexOf(heading),position,'Unexpected duplicate: '+heading);
    previous=position;
  }
});
