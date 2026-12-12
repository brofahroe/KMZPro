const test = require('node:test');
const assert = require('node:assert/strict');
const JSZip = require('jszip');
const { DOMParser } = require('@xmldom/xmldom');
const { renumberNewPoles } = require('../src/kmzPoleRenumber');

function buildKml({
  includeUnmatchedPole = false,
  includeExtPoles = false,
  includeSlingWire = false,
} = {}) {
  const unmatchedPole = includeUnmatchedPole
    ? '<Placemark><name>Far Pole</name><Point><coordinates>0.01,0,0</coordinates></Point></Placemark>'
    : '';
  const extPoles = includeExtPoles
    ? `<Folder>
        <name>EXISTING POLE 7-4</name>
        <Placemark><name>Old EXT 1</name><Point><coordinates>0.0004,0,0</coordinates></Point></Placemark>
        <Placemark><name>Old EXT 2</name><Point><coordinates>0.0008,0,0</coordinates></Point></Placemark>
      </Folder>`
    : '';
  const slingWire = includeSlingWire
    ? `<Folder><name>EXISTING POLE 7-4</name><Placemark><name>Ext Pole Sling</name><Point><coordinates>0.0009,0,0</coordinates></Point></Placemark></Folder><Folder><name>SLING WIRE</name><Placemark><name>SW-177m</name><LineString><coordinates>0.00089,0.00001,0 0.00091,0.00001,0</coordinates></LineString></Placemark></Folder>`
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
          ${extPoles}
          ${slingWire}
        </Folder>
      </Document>
    </kml>`;
}

function buildMultiFdtKml() {
  const directions = {
    S01: [1, 0],
    S02: [0, 1],
    S03: [-1, 0],
    S04: [0, -1],
  };
  const clusters = [
    { fdt: 'FDT-AB1', longitude: 0 },
    { fdt: 'FDT-AB2', longitude: 0.02 },
  ]
    .map(({ fdt, longitude }) => {
      const segments = Object.entries(directions)
        .map(([segment, [longitudeDirection, latitudeDirection]]) => {
          const poles = [1, 2]
            .map((number) => {
              const distance = number * 0.0005;
              return `<Placemark><name>Old ${segment} Pole ${number}</name><Point><coordinates>${longitude + longitudeDirection * distance},${latitudeDirection * distance},0</coordinates></Point></Placemark>`;
            })
            .join('');
          return `<Folder><name>LINE-${segment}</name><Placemark><name>${fdt}-${segment}</name><LineString><coordinates>${longitude},0,0 ${longitude + longitudeDirection * 0.005},${latitudeDirection * 0.005},0</coordinates></LineString></Placemark><Folder><name>NEW POLE</name>${poles}</Folder></Folder>`;
        })
        .join('');
      return `<Folder><name>${fdt}</name><Folder><name>FDT</name><Placemark><name>${fdt}</name><Point><coordinates>${longitude},0,0</coordinates></Point></Placemark></Folder>${segments}</Folder>`;
    })
    .join('');
  return `<?xml version="1.0"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document>${clusters}</Document></kml>`;
}

function buildKmlWithExistingPoleSequence() {
  const existingPoles = Array.from({ length: 37 }, (_, index) => {
    const longitude = ((index + 1) * 0.0001).toFixed(4);
    return `<Placemark><name>Existing ${index + 1}</name><Point><coordinates>${longitude},0,0</coordinates></Point></Placemark>`;
  }).join('');
  return `<?xml version="1.0"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document>
    <Folder><name>LINE-S02</name>
      <Folder><name>FDT</name><Placemark><name>FDT-AB1</name><Point><coordinates>0,0,0</coordinates></Point></Placemark></Folder>
      <Placemark><name>Cable S02</name><LineString><coordinates>0,0,0 0.01,0,0</coordinates></LineString></Placemark>
      <Folder><name>EXISTING POLE 7-3</name>${existingPoles}</Folder>
      <Folder><name>NEW POLE 7-3</name><Placemark><name>New Pole With Sling</name><Point><coordinates>0.0038,0,0</coordinates></Point></Placemark></Folder>
      <Folder><name>SLING WIRE</name><Placemark><name>SW-36m</name><LineString><coordinates>0.00379,0.00001,0 0.00381,0.00001,0</coordinates></LineString></Placemark></Folder>
    </Folder>
  </Document></kml>`;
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
});

test('continues numbering through segments S01-S04 and subsequent FDTs', async () => {
  const result = await renumberNewPoles(Buffer.from(buildMultiFdtKml()), 'multi-fdt.kml');

  assert.deepEqual(
    result.results.map(({ newPoleId }) => newPoleId),
    Array.from({ length: 16 }, (_, index) => {
      const fdt = index < 8 ? 'FDT-AB1' : 'FDT-AB2';
      const segment = `S${String(Math.floor((index % 8) / 2) + 1).padStart(2, '0')}`;
      const poleNumber = String(index + 1).padStart(3, '0');
      return `${fdt}-${segment}-${poleNumber}`;
    })
  );
});

test('counts existing poles along the route when numbering a new pole after them', async () => {
  const result = await renumberNewPoles(
    Buffer.from(buildKmlWithExistingPoleSequence()),
    'existing-poles.kml'
  );

  assert.equal(result.summary.sequenceAnchorCount, 37);
  assert.equal(result.results[0].newPoleId, 'FDT-AB1-S02-038');
  assert.equal(result.results[0].hasSlingWire, true);
});

test('numbers EXT poles with a separate sequence starting at 01', async () => {
  const result = await renumberNewPoles(
    Buffer.from(buildKml({ includeExtPoles: true })),
    'sample.kml'
  );
  const numberedByPole = new Map(result.results.map((item) => [item.poleId, item]));

  assert.equal(result.summary.totalNewPoles, 3);
  assert.equal(result.summary.totalExtPoles, 2);
  assert.equal(numberedByPole.get('Pole A').newPoleId, 'FDT-AB1-S01-001');
  assert.equal(numberedByPole.get('Old EXT 1').newPoleId, 'EXT.001');
  assert.equal(numberedByPole.get('Old EXT 2').newPoleId, 'EXT.002');
  assert.equal(numberedByPole.get('Old EXT 1').poleType, 'ext');
  assert.match(result.outputBuffer.toString('utf8'), /<name>EXT.001<\/name>/);
});

test('numbers an EXT pole with Sling Wire in the NEW POLE sequence without renaming the wire', async () => {
  const result = await renumberNewPoles(
    Buffer.from(buildKml({ includeSlingWire: true })),
    'sample.kml'
  );
  const slingPole = result.results.find((item) => item.poleId === 'Ext Pole Sling');

  assert.equal(slingPole.newPoleId, 'FDT-AB1-S01-004');
  assert.equal(slingPole.poleType, 'ext');
  assert.equal(slingPole.hasSlingWire, true);
  assert.deepEqual(slingPole.slingWires, ['SW-177m']);
  const output = result.outputBuffer.toString('utf8');
  assert.match(output, /<name>FDT-AB1-S01-004<\/name>/);
  assert.match(output, /<name>SW-177m<\/name>/);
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
