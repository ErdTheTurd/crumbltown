/**
 * Cosmetics only. Ids are plain strings so a multiplayer peer can be told
 * "this hole wears skin:cookie" without sharing any other state.
 */
export const TABS = [
  { id: 'skin', label: 'Holes' },
  { id: 'puff', label: 'Gulp puffs' },
  { id: 'trail', label: 'Trails' },
  { id: 'tag', label: 'Name tags' },
];

export const CATALOG = [
  { id: 'skin:classic', cat: 'skin', name: 'Cracked earth', price: 0, blurb: 'The original hole, dug in honest dirt.' },
  { id: 'skin:cookie', cat: 'skin', name: 'Cookie crumb', price: 150, blurb: 'A golden crumbly rim with chocolate chips in the wall.' },
  { id: 'skin:pebble', cat: 'skin', name: 'River pebbles', price: 200, blurb: 'A ring of smooth stones, stacked like a dry wall.' },
  { id: 'skin:manhole', cat: 'skin', name: 'Manhole', price: 300, blurb: 'Iron cover rim with bolts, and a ladder going down.' },
  { id: 'skin:tin', cat: 'skin', name: 'Tin can', price: 400, blurb: 'A ribbed tin rim with rivets and a few honest dents.' },
  { id: 'skin:mossy', cat: 'skin', name: 'Mossy well', price: 500, blurb: 'Damp stone rim, with moss dripping down the wall.' },
  { id: 'skin:mosaic', cat: 'skin', name: 'Tile mosaic', price: 650, blurb: 'Hand-cut terracotta and sea-blue tiles all round.' },
  { id: 'skin:brick', cat: 'skin', name: 'Brick well', price: 800, blurb: 'Laid brick courses all the way to the bottom.' },
  { id: 'skin:sandbox', cat: 'skin', name: 'Sandbox', price: 1000, blurb: 'A plank rim around a sand-speckled wall.' },
  { id: 'puff:dust', cat: 'puff', name: 'Dust', price: 0, fx: 'dust', blurb: 'Plain dust kicked off the rim.' },
  { id: 'puff:leaves', cat: 'puff', name: 'Autumn leaves', price: 150, fx: 'leaves', blurb: 'A flurry of leaves when something drops in.' },
  { id: 'puff:smoke', cat: 'puff', name: 'Chimney smoke', price: 300, fx: 'smoke', blurb: 'Slow grey puffs that drift up out of the hole.' },
  { id: 'puff:confetti', cat: 'puff', name: 'Confetti', price: 600, fx: 'confetti', blurb: 'Paper confetti for every gulp.' },
  { id: 'trail:none', cat: 'trail', name: 'No trail', price: 0, blurb: 'Nothing left behind while you roll.' },
  { id: 'trail:dust', cat: 'trail', name: 'Dust kicks', price: 150, fx: 'dust-kick', blurb: 'Small dust puffs as you move.' },
  { id: 'trail:crumbs', cat: 'trail', name: 'Crumb trail', price: 350, fx: 'crumbs', blurb: 'Crumbs drop behind you as you move.' },
  { id: 'tag:plain', cat: 'tag', name: 'Plain', price: 0, blurb: 'The standard name label.' },
  { id: 'tag:ticket', cat: 'tag', name: 'Ticket', price: 120, blurb: 'A paper ticket with notched ends.' },
  { id: 'tag:kraft', cat: 'tag', name: 'Kraft label', price: 150, blurb: 'Brown shipping tag with a string hole.' },
  { id: 'tag:ribbon', cat: 'tag', name: 'Ribbon', price: 250, blurb: 'A moss-green ribbon banner.' },
  { id: 'tag:chalk', cat: 'tag', name: 'Chalkboard', price: 400, blurb: 'Chalk letters on a wooden slate.' },
  { id: 'tag:stamp', cat: 'tag', name: 'Rubber stamp', price: 600, blurb: 'Bold ink stamp with a double border.' },
];

export const ITEMS = Object.fromEntries(CATALOG.map((item) => [item.id, item]));

export const DEFAULT_COSMETICS = Object.freeze({
  skin: 'skin:classic',
  puff: 'puff:dust',
  trail: 'trail:none',
  tag: 'tag:plain',
});

export function tierOf(item) {
  if (item.price === 0) return 'Free';
  if (item.price <= 200) return 'Common';
  if (item.price <= 500) return 'Uncommon';
  return 'Rare';
}

export function fxOf(id) {
  const item = ITEMS[id];
  return item && item.fx ? item.fx : null;
}
