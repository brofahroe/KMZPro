const JSZip = require('jszip');
const { DOMParser, XMLSerializer } = require('@xmldom/xmldom');
const { parseKmzBuffer } = require('./kmzParser');
const { distMeters, parseCoords, pointToLineProj } = require('./geo');

const DEFAULT_TOLERANCE_METERS = 10;

function getDirectChild(parent, tagName) {
  for (let i = 0; i < parent.childNodes.length; i++) {
    const node = parent.childNodes[i];
    if (node.nodeType === 1 && node.nodeName === tagName) return node;
  }
  return null;
}

function getDirectChildren(parent, tagName) {
  const children = [];
  for (let i = 0; i < parent.childNodes.length; i++) {
    const node = parent.childNodes[i];
    if (node.nodeType === 1 && node.nodeName === tagName) children.push(node);
  }
  return children;
}

function getElementText(parent, tagName) {
  const element = getDirectChild(parent, tagName);
  return element ? (element.textContent || '').trim() : '';
}

function collectSlingWires(root) {
  const slingWires = [];

  function walk(folder, insideSlingFolder = false) {
    const folderName = getElementText(folder, 'name');
    const inSlingFolder = insideSlingFolder || /\bSLING\b/i.test(folderName);
    if (inSlingFolder) {
      for (const placemark of getDirectChildren(folder, 'Placemark')) {
        const lineStrings = Array.from(placemark.getElementsByTagName('LineString'))
          .map((lineString) => parseCoords(getElementText(lineString, 'coordinates')))
          .filter((points) => points.length >= 2);
        if (lineStrings.length > 0) {
          slingWires.push({
            placemark,
            name: getElementText(placemark, 'name'),
            lineStrings,
          });
        }
      }
    }

    for (const child of getDirectChildren(folder, 'Folder')) {
      walk(child, inSlingFolder);
    }
  }

  walk(root);
  return slingWires;
}

function normalizeCode(value) {
  return String(value || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function isLineFolder(name) {
  return /^(?:LINE|SEGMENT|SEG)\b/i.test(name) || /^S\d{1,3}$/i.test(name);
}

function isFdtFolder(name) {
  return /^\s*\[?\s*FDT(?:\s|\]|-|_|$)/i.test(name);
}

function isNewPoleFolder(name) {
  return /^\s*\[?\s*NEW\s+POLE\b/i.test(name);
}

function isExtPoleFolder(name) {
  return (
    /^\s*\[?\s*EXT\.?\s*POLE\b/i.test(name) ||
    /^\s*\[?\s*EXISTING\s+POLE\b/i.test(name) && /\b7-4\b/i.test(name)
  );
}

function isExistingPoleFolder(name) {
  return /^\s*\[?\s*EXISTING\s+POLE\b/i.test(name);
}

function extractLineCode(cable, index) {
  const lineLabel = cable.line && cable.line !== 'MAIN'
    ? cable.line.replace(/^(?:LINE|SEGMENT|SEG)\s*[-_: ]*/i, '')
    : '';
  const cableName = cable.name || '';
  const segmentMatch =
    lineLabel.match(/(?:^|[-_\s])(S\d{1,3})(?:[-_\s]|$)/i) ||
    cableName.match(/(?:^|[-_\s])(S\d{1,3})(?:[-_\s]|$)/i);
  if (segmentMatch) {
    const segmentNumber = Number(segmentMatch[1].slice(1));
    return `S${String(segmentNumber).padStart(2, '0')}`;
  }

  const lineMatch = cableName.match(/\bLINE[\s_-]*([A-Z0-9]+)/i);
  if (lineMatch) return normalizeCode(lineMatch[1]);

  return normalizeCode(lineLabel || cableName) || `LINE-${String(index + 1).padStart(2, '0')}`;
}

function extractFdtCode(name, index) {
  const code = normalizeCode(name);
  return code && code !== 'FDT' ? code : `FDT-${String(index + 1).padStart(2, '0')}`;
}

function collectNetworkMarkers(root) {
  const fdts = [];
  const poles = [];

  function walk(folder, parentLine = 'MAIN', inheritedPoleType = null) {
    const folderName = getElementText(folder, 'name');
    const line = isLineFolder(folderName) ? folderName : parentLine;
    const poleType = isNewPoleFolder(folderName)
      ? 'new'
      : isExtPoleFolder(folderName)
        ? 'ext'
        : isExistingPoleFolder(folderName)
          ? 'anchor'
          : inheritedPoleType;

    if (isFdtFolder(folderName)) {
      for (const placemark of getDirectChildren(folder, 'Placemark')) {
        const point = getDirectChild(placemark, 'Point');
        const coordinates = getElementText(point, 'coordinates');
        const coord = parseCoords(coordinates)[0];
        if (coord) {
          fdts.push({
            name: getElementText(placemark, 'name') || folderName,
            line,
            coord,
          });
        }
      }
    }

    if (poleType) {
      for (const placemark of getDirectChildren(folder, 'Placemark')) {
        const point = getDirectChild(placemark, 'Point');
        const coordinates = getElementText(point, 'coordinates');
        const coord = parseCoords(coordinates)[0];
        if (coord) {
          poles.push({
            placemark,
            name: getElementText(placemark, 'name'),
            folder: folderName,
            poleType,
            line,
            coord,
          });
        }
      }
    }

    for (const child of getDirectChildren(folder, 'Folder')) {
      walk(child, line, poleType);
    }
  }

  walk(root);
  return { fdts, poles };
}

function chooseFdtForCable(cable, fdts, fdtCodes) {
  if (fdts.length === 1) return 0;

  const searchableNames = [cable.name || '', cable.line || '']
    .join(' ')
    .toUpperCase();
  const namedMatch = fdts
    .map((fdt, index) => ({ fdt, index }))
    .sort((a, b) => b.fdt.name.length - a.fdt.name.length)
    .find(({ fdt }, index) => {
      const code = fdtCodes[fdts.indexOf(fdt)];
      return (
        (fdt.name && fdt.name.toUpperCase() !== 'FDT' && searchableNames.includes(fdt.name.toUpperCase())) ||
        (code !== 'FDT' && searchableNames.includes(code))
      );
    });
  if (namedMatch) return namedMatch.index;

  const sameLine = fdts
    .map((fdt, index) => ({ fdt, index }))
    .filter(({ fdt }) => fdt.line !== 'MAIN' && fdt.line === cable.line);
  const candidates = sameLine.length > 0
    ? sameLine
    : fdts.map((fdt, index) => ({ fdt, index }));

  let bestIndex = candidates[0].index;
  let bestDistance = Infinity;
  for (const { fdt, index } of candidates) {
    const startDistance = distMeters(fdt.coord, cable.pts[0]);
    const endDistance = distMeters(fdt.coord, cable.pts[cable.pts.length - 1]);
    const distance = Math.min(startDistance, endDistance);
    if (distance < bestDistance) {
      bestDistance = distance;
      bestIndex = index;
    }
  }
  return bestIndex;
}

function getNameElement(xmlDoc, placemark) {
  let nameElement = getDirectChild(placemark, 'name');
  if (!nameElement) {
    nameElement = xmlDoc.createElement('name');
    placemark.insertBefore(nameElement, placemark.firstChild);
  }
  return nameElement;
}

async function extractKml(buffer, filename) {
  if (filename.toLowerCase().endsWith('.kml')) {
    return { zip: null, kmlName: filename, kmlText: buffer.toString('utf8') };
  }

  const zip = await JSZip.loadAsync(buffer);
  const kmlFile =
    zip.file('doc.kml') ||
    Object.values(zip.files).find((file) => file.name.toLowerCase().endsWith('.kml'));
  if (!kmlFile) {
    throw new Error(`Tidak ditemukan file .kml di dalam ${filename}`);
  }
  return { zip, kmlName: kmlFile.name, kmlText: await kmlFile.async('string') };
}

async function renumberNewPoles(buffer, filename = 'input.kmz', options = {}) {
  const toleranceValue = Number(options.toleranceMeters);
  const toleranceMeters =
    Number.isFinite(toleranceValue) && toleranceValue >= 0
      ? toleranceValue
      : DEFAULT_TOLERANCE_METERS;
  const extracted = await extractKml(buffer, filename);
  const parsedKmz = await parseKmzBuffer(buffer, filename);
  const xmlDoc = new DOMParser().parseFromString(extracted.kmlText, 'text/xml');
  const root = xmlDoc.getElementsByTagName('Document')[0] || xmlDoc.documentElement;
  if (!root) throw new Error('Struktur KML tidak valid.');

  const { fdts, poles } = collectNetworkMarkers(root);
  const slingWires = collectSlingWires(root);
  const cables = parsedKmz.cables.filter((cable) => cable.pts.length >= 2);
  if (poles.length === 0) {
    throw new Error('Tidak ditemukan pole di dalam folder NEW POLE atau EXT. POLE.');
  }
  if (cables.length === 0) {
    throw new Error('Tidak ditemukan jalur kabel (LineString) di dalam file KMZ/KML.');
  }
  if (fdts.length === 0) {
    throw new Error('Tidak ditemukan titik FDT di dalam file KMZ/KML.');
  }

  const fdtCodes = fdts.map((fdt, index) => extractFdtCode(fdt.name, index));
  const routes = cables.map((cable, index) => {
    const fdtIndex = chooseFdtForCable(cable, fdts, fdtCodes);
    const fdt = fdts[fdtIndex];
    const endDistance = distMeters(fdt.coord, cable.pts[cable.pts.length - 1]);
    const startDistance = distMeters(fdt.coord, cable.pts[0]);
    return {
      cable,
      fdtIndex,
      fdtCode: fdtCodes[fdtIndex],
      lineCode: extractLineCode(cable, index),
      reversed: endDistance < startDistance,
    };
  });

  const assigned = [];
  const unmatched = [];
  for (const pole of poles) {
    const sameLineRoutes = pole.line === 'MAIN'
      ? []
      : routes.filter((route) => route.cable.line === pole.line);
    const candidates = sameLineRoutes.length > 0 ? sameLineRoutes : routes;
    let best = null;
    for (const route of candidates) {
      const projection = pointToLineProj(pole.coord, route.cable.pts);
      if (!best || projection.dist < best.projection.dist) {
        best = { route, projection };
      }
    }

    if (!best || best.projection.dist > toleranceMeters) {
      if (pole.poleType !== 'anchor') {
        unmatched.push({
          poleId: pole.name || '(Tanpa Nama)',
          folder: pole.folder,
          poleType: pole.poleType,
          lineCode: pole.line === 'MAIN' ? '' : extractLineCode({ line: pole.line }, 0),
          distanceMeters: best ? Math.round(best.projection.dist * 100) / 100 : null,
          reason: best
            ? `Jarak ke jalur terdekat melebihi toleransi ${toleranceMeters} m.`
            : 'Tidak ditemukan jalur kabel yang cocok.',
        });
      }
      continue;
    }

    const { route, projection } = best;
    assigned.push({
      pole,
      route,
      fdtCode: route.fdtCode,
      lineCode: route.lineCode,
      chainageMeters: route.reversed
        ? projection.totalLen - projection.chainage
        : projection.chainage,
      distanceMeters: projection.dist,
    });
  }

  assigned.sort((a, b) =>
    a.route.fdtIndex - b.route.fdtIndex ||
    a.lineCode.localeCompare(b.lineCode, undefined, { numeric: true }) ||
    a.chainageMeters - b.chainageMeters
  );

  const slingWiresByPole = new Map();
  for (const slingWire of slingWires) {
    let bestMatch = null;
    for (const item of assigned) {
      if (item.pole.poleType === 'anchor') continue;
      for (const linePoints of slingWire.lineStrings) {
        const projection = pointToLineProj(item.pole.coord, linePoints);
        if (!bestMatch || projection.dist < bestMatch.distanceMeters) {
          bestMatch = { item, distanceMeters: projection.dist };
        }
      }
    }
    if (!bestMatch || bestMatch.distanceMeters > toleranceMeters) continue;
    const polePlacemark = bestMatch.item.pole.placemark;
    const matchedWires = slingWiresByPole.get(polePlacemark) || [];
    matchedWires.push(slingWire.name || '(Tanpa Nama)');
    slingWiresByPole.set(polePlacemark, matchedWires);
  }

  const results = [];
  let renumberedCount = 0;
  const sequenceByType = { new: 0, ext: 0 };
  let sequenceAnchorCount = 0;
  for (const item of assigned) {
    if (item.pole.poleType === 'anchor') {
      sequenceByType.new++;
      sequenceAnchorCount++;
      continue;
    }

    const poleSlingWires = slingWiresByPole.get(item.pole.placemark) || [];
    const hasSlingWire = poleSlingWires.length > 0;
    const numberingType = item.pole.poleType === 'new' || hasSlingWire ? 'new' : 'ext';
    const number = ++sequenceByType[numberingType];
    const newName =
      numberingType === 'ext'
        ? `EXT.${String(number).padStart(3, '0')}`
        : `${item.fdtCode}-${item.lineCode}-${String(number).padStart(3, '0')}`;
    const oldName = item.pole.name || '(Tanpa Nama)';
    const changed = oldName !== newName;
    if (changed) {
      getNameElement(xmlDoc, item.pole.placemark).textContent = newName;
      renumberedCount++;
    }
    results.push({
      poleId: oldName,
      newPoleId: newName,
      fdtCode: item.fdtCode,
      lineCode: item.lineCode,
      poleType: item.pole.poleType,
      hasSlingWire,
      slingWires: poleSlingWires,
      chainageMeters: Math.round(item.chainageMeters * 10) / 10,
      distanceMeters: Math.round(item.distanceMeters * 100) / 100,
      changed,
    });
  }

  const updatedKml = new XMLSerializer().serializeToString(xmlDoc);
  const outputBuffer = extracted.zip
    ? await extracted.zip
        .file(extracted.kmlName, updatedKml)
        .generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' })
    : Buffer.from(updatedKml, 'utf8');

  return {
    summary: {
      totalNewPoles: poles.filter((pole) => pole.poleType === 'new').length,
      totalExtPoles: poles.filter((pole) => pole.poleType === 'ext').length,
      sequenceAnchorCount,
      renumberedCount,
      alreadyCorrectCount:
        assigned.filter((item) => item.pole.poleType !== 'anchor').length - renumberedCount,
      unmatchedCount: unmatched.length,
      fdtCount: fdts.length,
      lineCount: new Set(routes.map((route) => `${route.fdtCode}\u0000${route.lineCode}`)).size,
      totalSlingWires: slingWires.length,
      slingPoleCount: slingWiresByPole.size,
      toleranceMeters,
    },
    results,
    unmatched,
    outputBuffer,
  };
}

module.exports = { renumberNewPoles, DEFAULT_TOLERANCE_METERS };
