/**
 * Temel mutfak malzemelerinin tahmini fiyatını günceller ve fiyatlar.json yazar. Haftada bir GitHub Actions çalıştırır.
 *
 * Kaynak: hepsihal.com açık API'si (marketfiyati.org.tr ve zincir marketlerin raf kayıtları). Tek istek atılır.
 * Zincirlerin ORTANCA kg/litre fiyatı alınır, ortalama gramajlarla tarif birimine (adet, su bardağı…) çevrilir.
 */
import { readFileSync, writeFileSync } from 'node:fs';

const URL = 'https://hepsihal.com/api/v1/prices/retail-board';
const OUT = new globalThis.URL('./fiyatlar.json', import.meta.url);
const MIN_CHAINS = 2;
const MAX_AGE_DAYS = 7;
/** Bir güncellemede bu kattan fazla değişen fiyat alınmaz; eskisi kalır ve günlüğe yazılır. */
const MAX_JUMP = 2.5;

/** Malzeme → kaynak ürün ve her birimin kg/litre (yumurtada adet) karşılığı. Ortalama değerlerdir. */
const MAP = {
  'Dana kıyma': { slug: 'dana-kiyma', per: { g: 0.001 } },
  'Kuşbaşı dana': { slug: 'dana-kusbasi', per: { g: 0.001 } },
  'Tavuk göğsü': { slug: 'tavuk-gogsu', per: { g: 0.001 } },
  'Bütün tavuk': { slug: 'pilic-butun', per: { adet: 1.6 } },
  Yumurta: { slug: 'yumurta', per: { adet: 1 } },
  Süt: { slug: 'sut', per: { 'su b.': 0.2 } },
  Yoğurt: { slug: 'yogurt', per: { g: 0.001 } },
  'Beyaz peynir': { slug: 'beyaz-peynir', per: { g: 0.001 } },
  Domates: { slug: 'domates', per: { adet: 0.13 } },
  'Kuru soğan': { slug: 'sogan-kuru', per: { adet: 0.13 } },
  'Sivri biber': { slug: 'biber-sivri', per: { adet: 0.025 } },
  'Çarliston biber': { slug: 'biber-carliston', per: { adet: 0.04 } },
  Havuç: { slug: 'havuc', per: { adet: 0.09 } },
  Patates: { slug: 'patates', per: { adet: 0.17 } },
  Limon: { slug: 'limon', per: { adet: 0.12 } },
  Mantar: { slug: 'mantar', per: { g: 0.001 } },
  Brokoli: { slug: 'brokoli', per: { g: 0.001 } },
  Kabak: { slug: 'kabak-sakiz', per: { adet: 0.2 } },
  Salatalık: { slug: 'salatalik', per: { adet: 0.12 } },
  Muz: { slug: 'muz-yerli', per: { adet: 0.16 } },
  Nar: { slug: 'nar', per: { adet: 0.3 } },
  'Bostan patlıcan': { slug: 'patlican', per: { adet: 0.25 } },
  Pirinç: { slug: 'pirinc', per: { 'su b.': 0.185, 'yemek k.': 0.013 } },
  'Pilavlık bulgur': { slug: 'bulgur', per: { 'su b.': 0.17 } },
  'Köftelik bulgur': { slug: 'bulgur', per: { 'su b.': 0.17 } },
  'Kırmızı mercimek': { slug: 'mercimek', per: { 'su b.': 0.18 } },
  'Yeşil mercimek': { slug: 'yesil-mercimek', per: { 'su b.': 0.18 } },
  Nohut: { slug: 'nohut', per: { 'su b.': 0.18 } },
  'Kuru fasulye': { slug: 'kuru-fasulye', per: { 'su b.': 0.18 } },
  Un: { slug: 'un', per: { 'su b.': 0.12, 'yemek k.': 0.01 } },
  'Toz şeker': { slug: 'toz-seker', per: { 'su b.': 0.19, 'yemek k.': 0.012 } },
  'Ayçiçek yağı': { slug: 'aycicek-yagi', per: { 'su b.': 0.2, 'yemek k.': 0.012 } },
  'Kuru kayısı': { slug: 'kuru-kayisi', per: { g: 0.001 } },
  'Kuru incir': { slug: 'kuru-incir', per: { g: 0.001 } },
  'Kuru üzüm': { slug: 'kuru-uzum', per: { g: 0.001 } },
};

const median = (a) => {
  const s = [...a].sort((x, y) => x - y);
  const k = s.length >> 1;
  return s.length % 2 ? s[k] : (s[k - 1] + s[k]) / 2;
};

const old = JSON.parse(readFileSync(OUT, 'utf8'));
const res = await fetch(URL, { signal: AbortSignal.timeout(30000) });
if (!res.ok) throw new Error(`Kaynak yanıt vermedi (${res.status}); fiyatlar değişmedi.`);
const bySlug = new Map((await res.json()).items.map((i) => [i.productSlug, i]));
const oldest = Date.now() - MAX_AGE_DAYS * 864e5;
const prices = {};
const kept = [];
let date = '';
let updated = 0;

for (const [name, { slug, per }] of Object.entries(MAP)) {
  const prev = old.prices[name];
  const fresh = (bySlug.get(slug)?.chains ?? []).filter((c) => Number(c.price) > 0 && Date.parse(c.recordedDate) >= oldest);
  if (fresh.length < MIN_CHAINS) {
    if (prev) prices[name] = prev;
    kept.push(`${name}: güncel kayıt yok`);
    continue;
  }
  const med = median(fresh.map((c) => Number(c.price)));
  const next = Object.fromEntries(Object.entries(per).map(([u, w]) => [u, Number((med * w).toPrecision(3))]));
  if (prev && Object.entries(next).some(([u, v]) => prev[u] && (v / prev[u] > MAX_JUMP || prev[u] / v > MAX_JUMP))) {
    prices[name] = prev;
    kept.push(`${name}: sıçrama ${JSON.stringify(prev)} → ${JSON.stringify(next)}`);
    continue;
  }
  prices[name] = next;
  updated++;
  for (const c of fresh) if (c.recordedDate > date) date = c.recordedDate;
}
if (updated < Object.keys(MAP).length / 2) throw new Error(`Yalnızca ${updated} ürün güncellenebildi; dosyaya dokunulmadı.`);

const source = 'hepsihal.com (marketfiyati.org.tr ve zincir market kayıtları)';
writeFileSync(OUT, JSON.stringify({ v: 1, date: date.slice(0, 10), source, prices }, null, 2) + '\n');
console.log(`${updated} fiyat güncellendi (${date.slice(0, 10)}).`);
if (kept.length) console.log('Eski fiyatı korunan:\n  ' + kept.join('\n  '));
