/**
 * Writes data/catalog/systems.json, the hand-reviewed list of networks. Run it once to bootstrap or when the
 * discovery index gains a city; it keeps every entry that is already in the file.
 */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { CACHE, DATA, readJson, slugify, writeJson } from './lib.ts';
import type { ValidatorCity } from './types.ts';
import type { SystemDef } from './types.ts';

/** Sources that together form one city network. The first one names the network. */
const MERGE: [id: string, sources: string[], city?: string, names?: string, article?: string][] = [
  ['berlin', ['berlin', 'berlin_s-bahn'], 'Berlin', 'Berlin U-Bahn and S-Bahn'],
  ['hamburg', ['hamburg', 'hamburg_s-bahn'], 'Hamburg', 'Hamburg U-Bahn and S-Bahn'],
  ['munich', ['munich', 'munich_s-bahn'], 'Munich', 'Munich U-Bahn and S-Bahn'],
  ['nuremberg', ['nuremberg', 'nuremberg_s-bahn'], 'Nuremberg', 'Nuremberg U-Bahn and S-Bahn'],
  ['stuttgart', ['stuttgart', 'stuttgart_s-bahn'], 'Stuttgart', 'Stuttgart Stadtbahn and S-Bahn'],
  ['frankfurt', ['frankfurt', 'rhine-main_s-bahn'], 'Frankfurt', 'Frankfurt U-Bahn and Rhine-Main S-Bahn'],
  ['vienna', ['vienna', 'vienna_s-bahn'], 'Vienna', 'Vienna U-Bahn and S-Bahn'],
  ['paris', ['paris', 'paris_rer'], 'Paris', 'Paris Métro and RER'],
  ['budapest', ['budapest', 'budapest_hev'], 'Budapest', 'Budapest Metro and HÉV'],
  ['moscow', ['moscow', 'moscow_-_aeroexpress'], 'Moscow', 'Moscow Metro'],
  ['rome', ['rome', 'rome_-_leonardo_express'], 'Rome', 'Rome Metro'],
  ['london', ['london'], 'London', 'London Underground, DLR, Overground and Elizabeth line'],
  ['new-york', ['new_york_city', 'new_york_city_-_path', 'new_york_city_-_staten_island', 'new_york_-_jfk_airport', 'new_york_city_-_new_jersey', 'newark'], 'New York City', 'New York City Subway and PATH'],
  ['philadelphia', ['philadelphia', 'philadelphia_-_patco', 'philadelphia_-_snjrg'], 'Philadelphia', 'SEPTA Metro and PATCO'],
  ['rio-de-janeiro', ['rio_de_janeiro', 'rio_de_janeiro_-_supervia'], 'Rio de Janeiro', 'Rio de Janeiro Metro and SuperVia'],
  ['sao-paulo', ['so_paulo', 'so_paulo_-_cptm'], 'São Paulo', 'São Paulo Metro and CPTM'],
  ['shanghai', ['shanghai', 'shanghai_-_s-train'], 'Shanghai', 'Shanghai Metro'],
  ['delhi', ['delhi', 'noida', 'meerut'], 'Delhi', 'Delhi Metro and NCR rapid transit'],
  ['chiba', ['chiba', 'chiba_-_toyo', 'chiba_-_yukarigaoka'], 'Chiba', 'Chiba Urban Monorail and Tōyō Rapid Railway'],
  ['kobe', ['kobe', 'kobe_new_transit'], 'Kobe', 'Kobe Municipal Subway and New Transit'],
  ['osaka', ['osaka', 'osaka_-_rapit'], 'Osaka', 'Osaka Metro'],
  ['saitama', ['saitama', 'saitama_-_ina'], 'Saitama', 'Saitama Rapid Railway and New Shuttle'],
  ['tokyo', ['tokyo', 'tokyo_-_toei', 'tokyo_-_rinkai', 'tokyo_-_yurikamome', 'tokyo_-_nippori-toneri_liner', 'tokyo_-_haneda_monorail', 'tokyo_-_tama_monorail', 'tokyo_-_tsukuba_express', 'tokyo_-_skyliner', 'tokyo_-_skytree_line', 'tokyo_-_keio_new_line', 'tokyo_-_meguro_line', 'tokyo_-_seibu_yurakucho-ikebukuro'], 'Tokyo', 'Tokyo Metro, Toei Subway and city rail'],
  ['yokohama', ['yokohama', 'yokohama_-_minatomirai', 'yokohama_-_denentoshi', 'kanazawa'], 'Yokohama', 'Yokohama Municipal Subway and Minatomirai Line'],
  ['seoul', ['seoul', 'incheon', 'incheon_-_airport'], 'Seoul', 'Seoul Metropolitan Subway'],
  ['bangkok', ['bangkok', 'bangkok_-_skytrain', 'bangkok_-_airport'], 'Bangkok', 'Bangkok MRT, BTS Skytrain and SRT'],
  ['taipei', ['taipei', 'taoyuan'], 'Taipei', 'Taipei, New Taipei and Taoyuan Metro'],
];
/** City names whose English form differs from the discovery index, or that need disambiguation. */
const CITY: Record<string, string> = {
  kiev: 'Kyiv', bangalore: 'Bengaluru', 'rhein-ruhr': 'Rhine-Ruhr', baixada_santista: 'Santos', 'san_jos-santa_clara': 'San José', san_juan_puerto_rico: 'San Juan',
  washington_dc: 'Washington, D.C.', valencia_carabobo: 'Valencia (Venezuela)', valencia: 'Valencia', 'johannesburg_-_gautrain': 'Johannesburg', eastern_cape: 'Port Elizabeth and East London',
  newcastle_nlr: 'Newcastle (Australia)', newcastle: 'Newcastle upon Tyne', 'bremen_s-bahn': 'Bremen', 'dresden_s-bahn': 'Dresden', 'hannover_s-bahn': 'Hanover', 'leipzig_s-bahn': 'Leipzig', 'magdeburg_s-bahn': 'Magdeburg',
  okinawa: 'Naha', mauritius: 'Port Louis', 'minneapolis-st_paul': 'Minneapolis–Saint Paul', 'kamakura-enoshima': 'Kamakura', cariri: 'Juazeiro do Norte', cadiz: 'Cádiz',
};
/** English Wikipedia titles for cities where the plain name is not the city article. */
const CITY_ARTICLE: Record<string, string> = {
  'Rhine-Ruhr': 'Rhine-Ruhr', Santos: 'Santos, São Paulo', 'San José': 'San Jose, California', 'San Juan': 'San Juan, Puerto Rico', 'Valencia (Venezuela)': 'Valencia, Venezuela',
  'Port Elizabeth and East London': 'Eastern Cape', 'Newcastle (Australia)': 'Newcastle, New South Wales', 'Minneapolis–Saint Paul': 'Minneapolis–Saint Paul', Newark: 'Newark, New Jersey',
  Norfolk: 'Norfolk, Virginia', Orlando: 'Orlando, Florida', Portland: 'Portland, Oregon', Phoenix: 'Phoenix, Arizona', Charlotte: 'Charlotte, North Carolina', Buffalo: 'Buffalo, New York',
  Austin: 'Austin, Texas', Jacksonville: 'Jacksonville, Florida', Waterloo: 'Waterloo, Ontario', Sacramento: 'Sacramento, California', Suzhou: 'Suzhou', Taizhou: 'Taizhou, Zhejiang', Fuzhou: 'Fuzhou',
  Newcastle: 'Newcastle upon Tyne', Santiago: 'Santiago', Valencia: 'Valencia', Mendoza: 'Mendoza, Argentina', 'Las Vegas': 'Las Vegas', Cleveland: 'Cleveland', Kobe: 'Kobe', Izmir: 'İzmir', Salvador: 'Salvador, Bahia', Natal: 'Natal, Rio Grande do Norte', Sobral: 'Sobral, Ceará',
  Hyderabad: 'Hyderabad', 'St. Louis': 'St. Louis', Naha: 'Naha', Denver: 'Denver', Dallas: 'Dallas', Tunis: 'Tunis', Palma: 'Palma de Mallorca', Lagos: 'Lagos', Tampere: 'Tampere', Seattle: 'Seattle', Bergen: 'Bergen', Rostock: 'Rostock',
};
/** Metro systems on the reference list whose city label differs from ours. */
const WIKI: Record<string, string[]> = {
  bengaluru: ['Namma Metro'], delhi: ['Delhi Metro', 'Delhi–Meerut Regional Rapid Transit System', 'Gurugram Metro', 'Noida Metro', 'Meerut Metro'], mumbai: ['Mumbai Metro', 'Navi Mumbai Metro'],
  chiba: ['Tōyō Rapid Railway Line'], saitama: ['New Shuttle', 'Saitama Rapid Railway Line'], seoul: ['Seoul Metropolitan Subway', 'Shinbundang Line (Neo Trans)', 'Gimpo Goldline', 'Incheon Subway'],
  taipei: ['Taipei Metro', 'New Taipei Metro', 'Taoyuan Metro'], kyiv: ['Kyiv Metro'], 'san-francisco': ['BART'], 'san-juan': ['Tren Urbano'], guangzhou: ['Guangzhou Metro', 'Foshan Metro'], 'valencia-venezuela': ['Metro Valencia'], valencia: [],
  singapore: ['Mass Rapid Transit'], 'new-york': ['New York City Subway', 'Staten Island Railway', 'PATH'], yokohama: ['Yokohama Municipal Subway', 'Minatomirai Line', 'Kanazawa Seaside Line'],
};

const cities = readJson<ValidatorCity[]>(join(CACHE, 'stage/validator-cities.json'));
const wiki = readJson<{ metros: { name: string; city: string; article: string }[] }>(join(CACHE, 'stage/wikipedia-metros.json')).metros;
const out = join(DATA, 'catalog/systems.json');
const existing: SystemDef[] = existsSync(out) ? readJson(out) : [];
const used = new Set(existing.flatMap((s) => s.sources));
const defs = [...existing];
const country = (slug: string) => cities.find((c) => c.slug === slug)!.countryPage;
const add = (id: string, sources: string[], city: string, name?: string) => {
  const wk = WIKI[id] ?? wiki.filter((m) => m.city === city).map((m) => m.name);
  defs.push({ id, city, cityArticle: CITY_ARTICLE[city] ?? city, country: country(sources[0]), name: name ?? wk[0], sources, metros: wk });
};
for (const [id, sources, city, name] of MERGE) if (!sources.some((s) => used.has(s))) { add(id, sources, city!, name); sources.forEach((s) => used.add(s)); }
for (const c of cities) {
  if (used.has(c.slug)) continue;
  const city = CITY[c.slug] ?? c.name.trim();
  add(slugify(city), [c.slug], city);
}
defs.sort((a, b) => a.id.localeCompare(b.id));
writeJson(out, defs);
const claimed = new Set(defs.flatMap((d) => d.metros));
console.log(`${defs.length} networks; metro systems on the reference list without a network:`, wiki.filter((m) => !claimed.has(m.name)).map((m) => `${m.name} (${m.city})`));
console.log('no metro on list:', defs.filter((d) => !d.metros.length).map((d) => d.id).join(' '));
const dup = defs.map((d) => d.id).filter((x, i, a) => a.indexOf(x) !== i); if (dup.length) console.log('DUPLICATE IDS', dup);
