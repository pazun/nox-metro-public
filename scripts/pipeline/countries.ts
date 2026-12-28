/** Discovery-index country page -> ISO code, main language of station signs, continent. */
export const COUNTRIES: Record<string, [iso: string, lang: string, continent: Continent]> = {
  algeria: ['DZ', 'ar', 'Africa'], argentina: ['AR', 'es', 'South America'], armenia: ['AM', 'hy', 'Asia'], australia: ['AU', 'en', 'Oceania'],
  austria: ['AT', 'de', 'Europe'], azerbaijan: ['AZ', 'az', 'Asia'], bangladesh: ['BD', 'bn', 'Asia'], belarus: ['BY', 'be', 'Europe'],
  belgium: ['BE', 'fr', 'Europe'], bolivia: ['BO', 'es', 'South America'], brazil: ['BR', 'pt', 'South America'], bulgaria: ['BG', 'bg', 'Europe'],
  canada: ['CA', 'en', 'North America'], chile: ['CL', 'es', 'South America'], china: ['CN', 'zh', 'Asia'], colombia: ['CO', 'es', 'South America'],
  'czech-republic': ['CZ', 'cs', 'Europe'], denmark: ['DK', 'da', 'Europe'], 'dominican-republic': ['DO', 'es', 'North America'],
  ecuador: ['EC', 'es', 'South America'], egypt: ['EG', 'ar', 'Africa'], ethiopia: ['ET', 'am', 'Africa'], finland: ['FI', 'fi', 'Europe'],
  france: ['FR', 'fr', 'Europe'], georgia: ['GE', 'ka', 'Asia'], germany: ['DE', 'de', 'Europe'], greece: ['GR', 'el', 'Europe'],
  hungary: ['HU', 'hu', 'Europe'], india: ['IN', 'hi', 'Asia'], indonesia: ['ID', 'id', 'Asia'], iran: ['IR', 'fa', 'Asia'],
  ireland: ['IE', 'en', 'Europe'], israel: ['IL', 'he', 'Asia'], italy: ['IT', 'it', 'Europe'], japan: ['JP', 'ja', 'Asia'],
  kazakhstan: ['KZ', 'kk', 'Asia'], malaysia: ['MY', 'ms', 'Asia'], mauritius: ['MU', 'en', 'Africa'], mexico: ['MX', 'es', 'North America'],
  netherlands: ['NL', 'nl', 'Europe'], nigeria: ['NG', 'en', 'Africa'], 'north-korea': ['KP', 'ko', 'Asia'], norway: ['NO', 'nb', 'Europe'],
  pakistan: ['PK', 'ur', 'Asia'], panama: ['PA', 'es', 'North America'], peru: ['PE', 'es', 'South America'], philippines: ['PH', 'en', 'Asia'],
  poland: ['PL', 'pl', 'Europe'], portugal: ['PT', 'pt', 'Europe'], qatar: ['QA', 'ar', 'Asia'], romania: ['RO', 'ro', 'Europe'],
  russia: ['RU', 'ru', 'Europe'], 'saudi-arabia': ['SA', 'ar', 'Asia'], senegal: ['SN', 'fr', 'Africa'], singapore: ['SG', 'en', 'Asia'],
  'south-africa': ['ZA', 'en', 'Africa'], 'south-korea': ['KR', 'ko', 'Asia'], spain: ['ES', 'es', 'Europe'], sweden: ['SE', 'sv', 'Europe'],
  switzerland: ['CH', 'fr', 'Europe'], taiwan: ['TW', 'zh', 'Asia'], thailand: ['TH', 'th', 'Asia'], tunisia: ['TN', 'ar', 'Africa'],
  turkey: ['TR', 'tr', 'Europe'], uk: ['GB', 'en', 'Europe'], ukraine: ['UA', 'uk', 'Europe'], 'united-arab-emirates': ['AE', 'ar', 'Asia'],
  usa: ['US', 'en', 'North America'], uzbekistan: ['UZ', 'uz', 'Asia'], venezuela: ['VE', 'es', 'South America'], vietnam: ['VN', 'vi', 'Asia'],
};
export type Continent = 'Africa' | 'Asia' | 'Europe' | 'North America' | 'South America' | 'Oceania';
