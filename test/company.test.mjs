import assert from 'node:assert/strict';
import test from 'node:test';
import { companySearch, companySource } from '../src/company.mjs';
import { openProfile, preparationQuestion } from '../src/profile.mjs';

test('Company Intel uses a selected public article and keeps attribution in the profile evidence', async () => {
  const matches = await companySearch('Example Org', async (target, options) => {
    const url = new URL(target);
    assert.equal(url.origin, 'https://en.wikipedia.org');
    assert.equal(url.searchParams.get('q'), 'Example Org');
    assert.equal(options.redirect, 'error');
    return Response.json({ pages: [
      { key: 'Example_Org', title: 'Example Org', description: 'Public organization', excerpt: '<b>Untrusted HTML</b>' },
    ] });
  });
  assert.deepEqual(matches, [{ key: 'Example_Org', title: 'Example Org', description: 'Public organization' }]);
  await assert.rejects(companySource(matches[0].key, async () =>
    Response.json({ type: 'disambiguation', title: 'Example Org', extract: 'Can refer to:' })), /bukan ringkasan/);
  const result = await companySource(matches[0].key, async url => {
    assert.equal(url, 'https://en.wikipedia.org/api/rest_v1/page/summary/Example_Org');
    return Response.json({ title: 'Example Org', extract: 'Example Org serves public libraries.', revision: '12345678', type: 'standard' });
  });
  const profile = openProfile(':memory:');
  try {
    profile.save('company', result.name, result.content);
    assert.equal(profile.meetingContext('Example Org'), undefined);
    profile.enable(true);
    const [source] = profile.meetingContext('Example Org');
    assert.match(source.excerpt, /oldid=12345678/);
    assert.match(source.excerpt, /public libraries/);
    assert.match(preparationQuestion('company', ''), /Cantumkan tautan sumber/);
  } finally { profile.close(); }
});

test('Company Intel melengkapi ringkasan Wikipedia dengan fakta bersumber Wikidata', async () => {
  const calls = [];
  const result = await companySource('Acme_Corp', async (target, options) => {
    calls.push(target);
    assert.equal(options.redirect, 'error');
    if (target.startsWith('https://en.wikipedia.org/')) {
      return Response.json({ title: 'Acme Corp', extract: 'Acme makes libraries.', revision: '42', type: 'standard', wikibase_item: 'Q123' });
    }
    if (target.startsWith('https://www.wikidata.org/wiki/Special:EntityData/Q123.json')) {
      return Response.json({ entities: { Q123: { claims: {
        P856: [{ mainsnak: { datavalue: { value: 'https://acme.example' } } }],
        P452: [{ mainsnak: { datavalue: { value: { id: 'Q777' } } } }],
        P159: [{ mainsnak: { datavalue: { value: { id: 'Q888' } } } }],
        P571: [{ mainsnak: { datavalue: { value: { time: '+1998-04-01T00:00:00Z' } } } }],
        P1128: [{ mainsnak: { datavalue: { value: { amount: '+1500' } } } }],
      } } } });
    }
    if (target.startsWith('https://www.wikidata.org/w/api.php')) {
      const url = new URL(target);
      assert.equal(url.searchParams.get('action'), 'wbgetentities');
      assert.equal(url.searchParams.get('ids'), 'Q777|Q888');
      return Response.json({ entities: { Q777: { labels: { en: { value: 'Software' } } }, Q888: { labels: { en: { value: 'Jakarta' } } } } });
    }
    throw new Error(`unexpected ${target}`);
  });
  assert.equal(calls.length, 3);
  assert.match(result.content, /Sumber: Wikipedia \(https:\/\/en\.wikipedia\.org\/w\/index\.php\?oldid=42\)/);
  assert.match(result.content, /Sumber: Wikidata \(https:\/\/www\.wikidata\.org\/wiki\/Q123\)/);
  assert.match(result.content, /Situs resmi: https:\/\/acme\.example/);
  assert.match(result.content, /Industri: Software/);
  assert.match(result.content, /Kantor pusat: Jakarta/);
  assert.match(result.content, /Didirikan: 1998/);
  assert.match(result.content, /Karyawan: 1\.500/);
  const withoutWikidata = await companySource('Acme_Corp', async target => {
    if (target.startsWith('https://en.wikipedia.org/')) {
      return Response.json({ title: 'Acme Corp', extract: 'Acme makes libraries.', revision: '43', type: 'standard', wikibase_item: 'Q123' });
    }
    throw new TypeError('offline');
  });
  assert.match(withoutWikidata.content, /oldid=43/);
  assert.doesNotMatch(withoutWikidata.content, /Sumber: Wikidata/);
});
