import type { City } from './types';

// Indian place data may use Latin transliteration with macrons and other
// combining accents. Fold only marks attached to Latin letters: marks in
// Telugu, Hindi and other native scripts are part of the actual spelling.
function foldLatinMarks(value: string) {
  return value.replace(/\p{Script=Latin}\p{Mark}*/gu, part =>
    part.normalize('NFD').replace(/\p{Mark}/gu, ''));
}

/** Display-friendly locality metadata. Never modifies the supplied City. */
export function toDisplayCity(city: City): City {
  if (typeof city.country !== 'string' || city.country.trim().toLowerCase() !== 'india') return city;
  const name = foldLatinMarks(city.name);
  const state = city.state === undefined ? undefined : foldLatinMarks(city.state);
  if (name === city.name && state === city.state) return city;
  return {
    ...city,
    ...(name !== city.name ? { name, sourceName: city.sourceName ?? city.name } : {}),
    ...(state !== city.state ? { state, sourceState: city.sourceState ?? city.state } : {}),
  };
}
