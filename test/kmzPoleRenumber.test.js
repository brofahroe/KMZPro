const test = require('node:test');
const assert = require('node:assert/strict');
const JSZip = require('jszip');
const { DOMParser } = require('@xmldom/xmldom');
const { renumberNewPoles } = require('../src/kmzPoleRenumber');

function buildKml({ includeUnmatchedPole = false } = {}) {
  const unmatchedPole = includeUnmatchedPole
    ? '<Placemark><name>Far Pole</name><Point><coordinates>0.01,0,0</coordinates></Point></Placemark>'
    : '';
  return `<?xml version="1.0" encoding="UTF-8"?>
    <kml xmlns="http://www.opengis.net/kml/2.2">
      <Document>
        <Folder>
          <name>LINE-S1</name>
          <Folder>
            <name>FDT</name>
            <Placemark><name>FDT-AB1</name><Point><coordinates>0,0,0</coordinates></Point></Placemark>
          </Folder>
          <Placemark>
            <name>Route S1</name>
            <LineString><coordinates>0.001,0,0 0,0,0</coordinates></LineString>
          </Placemark>
          <Folder>
            <name>NEW POLE 7-4</name>
            <Placemark><name>Pole C</name><Point><coordinates>0.00075,0,0</coordinates></Point></Placemark>
            <Placemark><name>Pole A</name><Point><coordinates>0.00025,0,0</coordinates></Point></Placemark>
            <Placemark><name>Pole B</name><Point><coordinates>0.0005,0,0</coordinates></Point></Placemark>
            ${unmatchedPole}
          </Folder>
          <Folder>
            <name>EXISTING POLE 7-4</name>
            <Placemark><name>Existing Pole</name><Point><coordinates>0.0001,0,0</coordinates></Point></Placemark>
          </Folder>
        </Folder>
      </Document>
    </kml>`;
}

function readPoleNames(kmlText) {
  const doc = new DOMParser().parseFromString(kmlText, 'text/xml');
  const folders = doc.getElementsByTagName('Folder');
  const newPoleFolders = Array.from(folders).filter((folder) => {
    const name = Array.from(folder.childNodes).find(
      (node) => node.nodeType === 1 && node.nodeName === 'name'
    );
    return name && /^NEW POLE/i.test(name.textContent.trim());
  });
  return newPoleFolders.flatMap((folder) =>
    Array.from(folder.getElementsByTagName('Placemark')).map((placemark) =>
      Array.from(placemark.childNodes).find(
        (node) => node.nodeType === 1 && node.nodeName === 'name'
      ).textContent
    )
  );
}

test('renumbers NEW POLE placemarks in cable order starting from the FDT', async () => {
  const result = await renumberNewPoles(Buffer.from(buildKml()), 'sample.kml');

  assert.equal(result.summary.renumberedCount, 3);
  assert.deepEqual(
    result.results.map((item) => [item.poleId, item.newPoleId]),
    [
      ['Pole A', 'FDT-AB1-S01-001'],
      ['Pole B', 'FDT-AB1-S01-002'],
      ['Pole C', 'FDT-AB1-S01-003'],
    ]
  );

  const output = result.outputBuffer.toString('utf8');
  assert.deepEqual(readPoleNames(output), [
    'FDT-AB1-S01-003',
    'FDT-AB1-S01-001',
    'FDT-AB1-S01-002',
  ]);
  assert.match(output, /<name>Existing Pole<\/name>/);
});

test('keeps poles outside the snap tolerance unchanged and reports them', async () => {
  const result = await renumberNewPoles(
    Buffer.from(buildKml({ includeUnmatchedPole: true })),
    'sample.kml',
    { toleranceMeters: 10 }
  );

  assert.equal(result.summary.unmatchedCount, 1);
  assert.equal(result.unmatched[0].poleId, 'Far Pole');
  assert.match(result.outputBuffer.toString('utf8'), /<name>Far Pole<\/name>/);
});

test('preserves non-KML assets in a KMZ archive', async () => {
  const inputZip = new JSZip();
  inputZip.file('doc.kml', buildKml());
  inputZip.file('icons/pole.png', Buffer.from('asset'));
  const inputBuffer = await inputZip.generateAsync({ type: 'nodebuffer' });

  const result = await renumberNewPoles(inputBuffer, 'sample.kmz');
  const outputZip = await JSZip.loadAsync(result.outputBuffer);

  assert.equal(await outputZip.file('icons/pole.png').async('string'), 'asset');
  assert.deepEqual(readPoleNames(await outputZip.file('doc.kml').async('string')), [
    'FDT-AB1-S01-003',
    'FDT-AB1-S01-001',
    'FDT-AB1-S01-002',
  ]);
});
