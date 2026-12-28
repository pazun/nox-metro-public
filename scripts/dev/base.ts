/** Address of the site under test. Other projects on this computer may use the same port, so make sure it is this one. */
export async function siteUnderTest(fallback: string): Promise<string> {
  const base = process.env.BASE ?? fallback, page = await (await fetch(base)).text();
  if (!page.includes('Nox Metro')) throw new Error(`${base} is not Nox Metro (${/<title>([^<]*)/.exec(page)?.[1] ?? 'no title'})`);
  return base;
}
