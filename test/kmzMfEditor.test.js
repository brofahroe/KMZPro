const test = require('node:test');
const assert = require('node:assert/strict');
const JSZip = require('jszip');
const { DOMParser } = require('@xmldom/xmldom');
const { editKmzForMf } = require('../src/kmzMfEditor');

function buildBaseKml() {
  return `<?xml version="1.0"?>
    <kml xmlns="http://www.opengis.net/kml/2.2">
      <Document>
        <Style id="new-pole-style"><IconStyle><color>ff0000ff</color></IconStyle></Style>
        <Style id="ext-pole-style"><IconStyle><color>ff00ff00</color></IconStyle></Style>
        <Folder>
          <name>LINE-S01</name>
          <Folder>
            <name>NEW POLE 7-3</name>
            <Placemark><name>Candidate Pole</name><Point><coordinates>0.0005,0,0</coordinates></Point></Placemark>
          </Folder>
          <Folder>
            <name>NEW POLE 7-4</name>
            <Placemark><name>Existing New Pole</name><styleUrl>#new-pole-style</styleUrl><Point><coordinates>0,0.01,0</coordinates></Point></Placemark>
          </Folder>
          <Folder>
            <name>EXISTING POLE 7-4</name>
            <Placemark><name>Existing Ext Pole</name><styleUrl>#ext-pole-style</styleUrl><Point><coordinates>0,0.02,0</coordinates></Point></Placemark>
          </Folder>
        </Folder>
      </Document>
    </kml>`;
}

const refKml = `<?xml version="1.0"?>
  <kml xmlns="http://www.opengis.net/kml/2.2">
    <Document><Placemark><name>MF Route</name><LineString><coordinates>0,0,0 0.001,0,0</coordinates></LineString></Placemark></Document>
  </kml>`;

async function getOutputKml(buffer) {
  const zip = await JSZip.loadAsync(buffer);
  const kmlFile = zip.file('doc.kml') || Object.values(zip.files).find((file) => file.name.endsWith('.kml'));
  return kmlFile.async('string');
}

function getPlacemarkByName(kmlText, name) {
  const doc = new DOMParser().parseFromString(kmlText, 'text/xml');
  return Array.from(doc.getElementsByTagName('Placemark')).find((placemark) =>
    Array.from(placemark.childNodes).some(
      (node) => node.nodeType === 1 && node.nodeName === 'name' && node.textContent === name
    )
  );
}

function getFolderNameForPlacemark(placemark) {
  const folder = placemark.parentNode;
  return Array.from(folder.childNodes).find(
    (node) => node.nodeType === 1 && node.nodeName === 'name'
  ).textContent;
}

test('upgrades matching poles into NEW POLE 7-4 by default', async () => {
  const result = await editKmzForMf(
    Buffer.from(buildBaseKml()),
    'cluster.kml',
    [{ buffer: Buffer.from(refKml), filename: 'mf.kml' }],
    { toleranceMeters: 5 }
  );

  assert.equal(result.changes[0].toFolder, 'NEW POLE 7-4');
  const kml = await getOutputKml(result.kmzBuffer);
  const candidate = getPlacemarkByName(kml, 'Candidate Pole');
  assert.equal(getFolderNameForPlacemark(candidate), 'NEW POLE 7-4');
  assert.equal(
    Array.from(candidate.childNodes).find(
      (node) => node.nodeType === 1 && node.nodeName === 'styleUrl'
    ).textContent,
    '#new-pole-style'
  );
});

test('upgrades matching poles into EXISTING POLE 7-4 when EXT. POLE is selected', async () => {
  const result = await editKmzForMf(
    Buffer.from(buildBaseKml()),
    'cluster.kml',
    [{ buffer: Buffer.from(refKml), filename: 'mf.kml' }],
    { toleranceMeters: 5, targetPoleFolder: 'EXISTING POLE 7-4' }
  );

  assert.equal(result.changes[0].toFolder, 'EXISTING POLE 7-4');
  assert.equal(result.summary.targetPoleFolder, 'EXISTING POLE 7-4');
  const kml = await getOutputKml(result.kmzBuffer);
  const candidate = getPlacemarkByName(kml, 'Candidate Pole');
  assert.equal(getFolderNameForPlacemark(candidate), 'EXISTING POLE 7-4');
  assert.equal(
    Array.from(candidate.childNodes).find(
      (node) => node.nodeType === 1 && node.nodeName === 'styleUrl'
    ).textContent,
    '#ext-pole-style'
  );
});
