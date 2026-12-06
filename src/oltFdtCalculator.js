const JSZip = require('jszip');
const { XMLParser } = require('fast-xml-parser');
const { parseCoords, distMeters, lineLengthMeters, pointToLineProj } = require('./geo');

const DEG_TO_RAD = Math.PI / 180.0;
const M_PER_DEG_LAT = 111132.92;

const xmlParser = new XMLParser({
  ignoreAttributes: false,
  removeNSPrefix: true,
  parseTagValue: false,
  isArray: (name) => name === 'Document' || name === 'Folder' || name === 'Placemark',
  processEntities: {
    enabled: true,
    maxTotalExpansions: 100000,
  },
});

function getText(val) {
  if (val === null || val === undefined) return '';
  if (typeof val === 'string' || typeof val === 'number' || typeof val === 'boolean') {
    return String(val).trim();
  }
  if (typeof val === 'object') {
    if (val['#text'] !== undefined) return String(val['#text']).trim();
  }
  return '';
}

function extractLineStringsFromPm(pm) {
  const results = [];
  const addLs = (ls) => {
    if (!ls) return;
    const arr = Array.isArray(ls) ? ls : [ls];
    for (const item of arr) {
      const coordStr = getText(item?.coordinates);
      if (coordStr) {
        const pts = parseCoords(coordStr);
        if (pts.length >= 2) results.push(pts);
      }
    }
  };
  addLs(pm.LineString);
  if (pm.MultiGeometry) {
    const mgs = Array.isArray(pm.MultiGeometry) ? pm.MultiGeometry : [pm.MultiGeometry];
    for (const mg of mgs) addLs(mg.LineString);
  }
  return results;
}

function extractPointsFromPm(pm) {
  const results = [];
  const addPt = (pt) => {
    if (!pt) return;
    const arr = Array.isArray(pt) ? pt : [pt];
    for (const item of arr) {
      const coordStr = getText(item?.coordinates);
      if (coordStr) {
        const pts = parseCoords(coordStr);
        if (pts.length > 0) results.push(pts[0]);
      }
    }
  };
  addPt(pm.Point);
  if (pm.MultiGeometry) {
    const mgs = Array.isArray(pm.MultiGeometry) ? pm.MultiGeometry : [pm.MultiGeometry];
    for (const mg of mgs) addPt(mg.Point);
  }
  return results;
}

function extractPolygonCentroidFromPm(pm) {
  const extractPoly = (poly) => {
    if (!poly) return null;
    const arr = Array.isArray(poly) ? poly : [poly];
    for (const item of arr) {
      const coordStr = getText(item?.outerBoundaryIs?.LinearRing?.coordinates);
      if (coordStr) {
        const pts = parseCoords(coordStr);
        if (pts.length > 0) {
          let sumLon = 0;
          let sumLat = 0;
          for (const p of pts) {
            sumLon += p.lon;
            sumLat += p.lat;
          }
          return { lon: sumLon / pts.length, lat: sumLat / pts.length };
        }
      }
    }
    return null;
  };
  const direct = extractPoly(pm.Polygon);
  if (direct) return direct;
  if (pm.MultiGeometry) {
    const mgs = Array.isArray(pm.MultiGeometry) ? pm.MultiGeometry : [pm.MultiGeometry];
    for (const mg of mgs) {
      const c = extractPoly(mg.Polygon);
      if (c) return c;
    }
  }
  return null;
}

function extractExtendedName(pm) {
  const ed = pm?.ExtendedData;
  if (!ed) return '';
  const checkEntries = (items) => {
    const arr = Array.isArray(items) ? items : items ? [items] : [];
    for (const it of arr) {
      const key = String(it?.['@_name'] || '').toLowerCase();
      if (/^(name|nama|id|code|kode|site|olt|fdt|label)$/.test(key)) {
        const v = getText(it?.value ?? it);
        if (v) return v;
      }
    }
    return '';
  };
  const fromData = checkEntries(ed.Data);
  if (fromData) return fromData;
  const sds = Array.isArray(ed.SchemaData) ? ed.SchemaData : ed.SchemaData ? [ed.SchemaData] : [];
  for (const sd of sds) {
    const v = checkEntries(sd.SimpleData);
    if (v) return v;
  }
  return '';
}

function isBroadContainerName(name) {
  return /(?:^|[^A-Z])(ALL|MF|MFM|HF|HFM|SF|SFM|FEEDER|SUBFEEDER|CLUSTER|APD|KABEL|CABLE|JALUR|ROUTE|RUTE|BOUNDARY|POLE|TIANG)(?=[^A-Z]|$)/i.test(
    name || ''
  );
}

function isOltFolder(name) {
  const s = (name || '').trim();
  if (!s || /^BOUNDARY\b/i.test(s)) return false;
  if (/^(?:NEW\s+|EXISTING\s+|TITIK\s+|LOKASI\s+)?(OLT|MINI[\s_-]*OLT|POP|STO|SHELTER)(?:[^A-Z]|$)/i.test(s)) {
    return true;
  }
  if (isBroadContainerName(s)) return false;
  return /(?:^|[^A-Z])(OLT|MINI[\s_-]*OLT|POP|STO|SHELTER)(?=[^A-Z]|$)/i.test(s);
}

function isOltPlacemarkName(name) {
  const s = (name || '').trim();
  if (!s) return false;
  return (
    /MINI[\s_-]*OLT/i.test(s) ||
    /(?:^|[^A-Z])OLT/i.test(s) ||
    /(?:^|[^A-Z])(POP|STO)(?=[^A-Z0-9]|$|\d)/i.test(s)
  );
}

function isFdtFolder(name) {
  const s = (name || '').trim();
  if (!s || /^BOUNDARY\b/i.test(s)) return false;
  if (/^(?:NEW\s+|EXISTING\s+|TITIK\s+|LOKASI\s+|PLAN\s+)?(FDT|ODC)(?:[^A-Z]|$)/i.test(s)) {
    return true;
  }
  if (isBroadContainerName(s)) return false;
  return /(?:^|[^A-Z])(FDT|ODC)(?=[^A-Z]|$)/i.test(s);
}

function isFdtPlacemarkName(name) {
  const s = (name || '').trim();
  if (!s) return false;
  return /(?:^|[^A-Z])(FDT|ODC)/i.test(s);
}

const SLACK_SPARE_DEFAULT_M = 20.0;
const MAX_COMPONENT_MATCH_DISTANCE_M = 100.0;

function isIgnoredPointFolder(name) {
  return /^(BOUNDARY\b|HP\b|FAT\b|SLACK\b|NEW\s+POLE|EXISTING\s+POLE|POLE\b|TIANG\b|JC\b|JOINT\s*CLOSURE)/i.test(
    (name || '').trim()
  );
}

function isBoundaryOrHpFolder(name) {
  return /^(BOUNDARY\b|HP\b|.*\bDROP\b|.*\bSLING\b)/i.test((name || '').trim());
}

function isSlackFolderOrName(name) {
  return /slack/i.test((name || '').trim());
}

function isJointClosureFolderOrName(name) {
  return /joint[\s_-]*closure|\bclosure\b|\bjc(?:\d+|\b|[-_])/i.test((name || '').trim());
}

function extractSlackSpareMeters(pmName, pm) {
  const ed = pm?.ExtendedData;
  const checkVal = (items) => {
    const arr = Array.isArray(items) ? items : items ? [items] : [];
    for (const it of arr) {
      const key = String(it?.['@_name'] || '').toLowerCase();
      if (/^(spare|spare_length_meters|slack|length|panjang)$/.test(key)) {
        const num = parseFloat(getText(it?.value ?? it));
        if (Number.isFinite(num) && num >= 0 && num <= 1000) return num;
      }
    }
    return null;
  };
  if (ed) {
    const v1 = checkVal(ed.Data);
    if (v1 !== null) return v1;
    const sds = Array.isArray(ed.SchemaData) ? ed.SchemaData : ed.SchemaData ? [ed.SchemaData] : [];
    for (const sd of sds) {
      const v2 = checkVal(sd.SimpleData);
      if (v2 !== null) return v2;
    }
  }
  const m =
    (pmName || '').match(/(?:slack|spare)[^\d]{0,12}(\d+(?:\.\d+)?)\s*m\b/i) ||
    (pmName || '').match(/(?:^|[\s([_-])(\d+(?:\.\d+)?)\s*m(?:\b|\))/i);
  if (m) {
    const val = parseFloat(m[1]);
    if (Number.isFinite(val) && val >= 1 && val <= 500) return val;
  }
  return SLACK_SPARE_DEFAULT_M;
}

function extractCableNominalLength(pmName, pm, len2D) {
  const ed = pm?.ExtendedData;
  const checkVal = (items) => {
    const arr = Array.isArray(items) ? items : items ? [items] : [];
    for (const it of arr) {
      const key = String(it?.['@_name'] || '').toLowerCase();
      if (/^(length|length_meters|panjang|cable_length|nominal_length)$/.test(key)) {
        const num = parseFloat(getText(it?.value ?? it));
        if (Number.isFinite(num) && num > 0) return num;
      }
    }
    return null;
  };
  if (ed) {
    const v1 = checkVal(ed.Data);
    if (v1 !== null && v1 >= len2D * 0.5) return v1;
    const sds = Array.isArray(ed.SchemaData) ? ed.SchemaData : ed.SchemaData ? [ed.SchemaData] : [];
    for (const sd of sds) {
      const v2 = checkVal(sd.SimpleData);
      if (v2 !== null && v2 >= len2D * 0.5) return v2;
    }
  }
  const m = (pmName || '').match(/(?:^|[^0-9])(\d+(?:\.\d+)?)\s*m\b/i);
  if (m) {
    const val = parseFloat(m[1]);
    if (Number.isFinite(val) && val > 0 && val >= len2D * 0.5) {
      return val;
    }
  }
  return null;
}

function isPoleFolder(name) {
  return /^(NEW\s+POLE|EXISTING\s+POLE|POLE\b|TIANG\b)/i.test((name || '').trim());
}

function isIgnoredCableFolder(name) {
  return /^(BOUNDARY\b|HP\b|.*\bDROP\b|.*\bSLING\b)/i.test((name || '').trim());
}

/**
 * Parse a KMZ/KML file specifically extracting OLTs, FDTs, Slacks, Joint Closures, and active cable LineStrings.
 * Handles nested <Document> elements (e.g. merged Google Earth KML/KMZ files).
 */
async function parseNetworkFile(buffer, filename = 'input.kmz') {
  let kmlText = null;
  if (filename.toLowerCase().endsWith('.kml')) {
    kmlText = buffer.toString('utf8');
  } else {
    const zip = await JSZip.loadAsync(buffer);
    const kmlFile =
      zip.file('doc.kml') ||
      Object.values(zip.files).find((f) => f.name.toLowerCase().endsWith('.kml'));
    if (!kmlFile) {
      throw new Error(`Tidak ditemukan file .kml di dalam ${filename}`);
    }
    kmlText = await kmlFile.async('string');
  }

  const parsed = xmlParser.parse(kmlText);
  const kmlRoot = parsed?.kml;
  if (!kmlRoot) {
    throw new Error(`Struktur KML tidak valid pada file ${filename}`);
  }

  const rootDocs = kmlRoot.Document || [];
  const rootFolders = kmlRoot.Folder || [];
  const rootPlacemarks = kmlRoot.Placemark || [];

  const firstDocName = rootDocs.length > 0 ? getText(rootDocs[0].name) : '';
  const docName = firstDocName || filename;

  const state = {
    filename,
    docName,
    clusterName: docName,
    olts: [],
    fdts: [],
    poles: [],
    slacks: [],
    jointClosures: [],
    cables: [],
    folderNames: new Set(),
    samplePointNames: [],
  };

  if (rootDocs.length === 1) {
    const topFolders = rootDocs[0].Folder || [];
    if (topFolders.length > 0) {
      const firstTop = getText(topFolders[0].name);
      if (
        firstTop &&
        !/^(LINE|SEGMENT|SEG|NEW POLE|EXISTING POLE|FDT|FAT|OLT|SLACK|BOUNDARY|HP )/i.test(firstTop)
      ) {
        state.clusterName = firstTop;
      }
    }
  }

  function walk(node, folderPath, isRoot = false) {
    if (!node || typeof node !== 'object') return;

    const fName = isRoot ? '' : getText(node.name);
    if (fName) state.folderNames.add(fName);
    const curPath = fName ? [...folderPath, fName] : folderPath;

    const insideIgnoredCable = curPath.some((p) => isIgnoredCableFolder(p));
    const insideIgnoredPoint = curPath.some((p) => isIgnoredPointFolder(p));
    const insideBoundaryOrHp = curPath.some((p) => isBoundaryOrHpFolder(p));
    const parentFolderName = curPath.length >= 2 ? curPath[curPath.length - 2] : '';
    const inOltContext =
      isOltFolder(fName) ||
      (!insideIgnoredPoint && !isBroadContainerName(fName) && isOltFolder(parentFolderName));
    const inFdtContext =
      isFdtFolder(fName) ||
      (!insideIgnoredPoint && !isBroadContainerName(fName) && isFdtFolder(parentFolderName));

    const placemarks = node.Placemark || [];
    for (const pm of placemarks) {
      const pmName = getText(pm.name) || extractExtendedName(pm);
      const pts = extractPointsFromPm(pm);
      const lines = extractLineStringsFromPm(pm);

      // Extract Points (or Polygon centroid for OLT/FDT shelters when no Point/LineString exists)
      let pointCoord = pts.length > 0 ? pts[0] : null;
      if (!pointCoord && lines.length === 0 && !insideIgnoredPoint) {
        if (inOltContext || inFdtContext || isOltPlacemarkName(pmName) || isFdtPlacemarkName(pmName)) {
          pointCoord = extractPolygonCentroidFromPm(pm);
        }
      }

      if (pointCoord) {
        if (state.samplePointNames.length < 15 && pmName && !insideIgnoredPoint) {
          state.samplePointNames.push(`${pmName}${fName ? ` [${fName}]` : ''}`);
        }
        const looksLikeOlt = isOltPlacemarkName(pmName);
        const looksLikeFdt = isFdtPlacemarkName(pmName);
        const looksLikeSlack = isSlackFolderOrName(pmName) || isSlackFolderOrName(fName);
        const looksLikeJc = isJointClosureFolderOrName(pmName) || isJointClosureFolderOrName(fName);

        if (looksLikeOlt || (inOltContext && !looksLikeFdt && !inFdtContext)) {
          if (!insideIgnoredPoint || inOltContext) {
            state.olts.push({
              name: pmName || fName || 'OLT',
              folder: fName || 'ROOT',
              sourceFile: filename,
              clusterName: state.clusterName,
              coord: pointCoord,
            });
          }
        } else if (looksLikeFdt || (inFdtContext && !looksLikeOlt)) {
          if (!insideIgnoredPoint || inFdtContext) {
            state.fdts.push({
              name: pmName || fName || 'FDT',
              folder: fName || 'ROOT',
              sourceFile: filename,
              clusterName: state.clusterName,
              coord: pointCoord,
            });
          }
        } else if (!insideBoundaryOrHp && looksLikeSlack) {
          state.slacks.push({
            name: pmName || fName || 'Slack',
            folder: fName || 'ROOT',
            sourceFile: filename,
            spareMeters: extractSlackSpareMeters(pmName, pm),
            coord: pointCoord,
          });
        } else if (!insideBoundaryOrHp && looksLikeJc) {
          state.jointClosures.push({
            name: pmName || fName || 'JC',
            folder: fName || 'ROOT',
            sourceFile: filename,
            coord: pointCoord,
          });
        } else if (isPoleFolder(fName) && pmName) {
          state.poles.push({
            name: pmName,
            lat: round6(pointCoord.lat),
            lon: round6(pointCoord.lon),
          });
        }
      }

      // Extract Cable LineStrings
      if (!insideIgnoredCable && !/^(SW-|SLING|BOUNDARY)/i.test(pmName)) {
        for (const linePts of lines) {
          const len2D = lineLengthMeters(linePts);
          if (len2D <= 0.05) continue;
          const nominalLengthMeters = extractCableNominalLength(pmName, pm, len2D);
          state.cables.push({
            name: pmName || fName || 'CABLE',
            folder: fName || 'ROOT',
            sourceFile: filename,
            clusterName: state.clusterName,
            pts: linePts,
            length2D: Math.round(len2D * 10) / 10,
            nominalLengthMeters,
          });
        }
      }
    }

    // Recurse into BOTH nested <Document> AND <Folder> elements!
    const subDocs = node.Document || [];
    for (const subDoc of subDocs) {
      walk(subDoc, curPath, false);
    }
    const subFolders = node.Folder || [];
    for (const sub of subFolders) {
      walk(sub, curPath, false);
    }
  }

  for (const d of rootDocs) walk(d, [], true);
  for (const f of rootFolders) walk(f, [], false);
  if (rootPlacemarks.length > 0) {
    walk({ Placemark: rootPlacemarks }, [], true);
  }

  return state;
}

function deduplicatePoints(items, mergeDistMeters = 5.0) {
  const out = [];
  for (const item of items) {
    const dup = out.find(
      (x) =>
        x.name.toUpperCase() === item.name.toUpperCase() &&
        distMeters(x.coord, item.coord) <= mergeDistMeters
    );
    if (!dup) out.push(item);
  }
  return out;
}

function computeBbox(pts) {
  let minLon = Infinity;
  let maxLon = -Infinity;
  let minLat = Infinity;
  let maxLat = -Infinity;
  for (const p of pts) {
    if (p.lon < minLon) minLon = p.lon;
    if (p.lon > maxLon) maxLon = p.lon;
    if (p.lat < minLat) minLat = p.lat;
    if (p.lat > maxLat) maxLat = p.lat;
  }
  return { minLon, maxLon, minLat, maxLat };
}

function bboxOverlap(b1, b2, marginLat, marginLon) {
  return (
    b1.minLat - marginLat <= b2.maxLat &&
    b1.maxLat + marginLat >= b2.minLat &&
    b1.minLon - marginLon <= b2.maxLon &&
    b1.maxLon + marginLon >= b2.minLon
  );
}

function buildChainages(pts) {
  const ch = [0];
  for (let i = 1; i < pts.length; i++) {
    ch.push(ch[i - 1] + distMeters(pts[i - 1], pts[i]));
  }
  return ch;
}

function interpolateAtChainage(pts, chainages, targetCh) {
  if (targetCh <= 0) return { ...pts[0] };
  const total = chainages[chainages.length - 1];
  if (targetCh >= total) return { ...pts[pts.length - 1] };
  for (let i = 0; i < pts.length - 1; i++) {
    const c0 = chainages[i];
    const c1 = chainages[i + 1];
    if (targetCh >= c0 && targetCh <= c1) {
      const span = c1 - c0;
      const t = span > 0 ? (targetCh - c0) / span : 0;
      return {
        lon: pts[i].lon + t * (pts[i + 1].lon - pts[i].lon),
        lat: pts[i].lat + t * (pts[i + 1].lat - pts[i].lat),
      };
    }
  }
  return { ...pts[pts.length - 1] };
}

function slicePolyline(pts, chainages, chStart, chEnd) {
  const forward = chEnd >= chStart;
  const lo = forward ? chStart : chEnd;
  const hi = forward ? chEnd : chStart;
  const out = [interpolateAtChainage(pts, chainages, lo)];
  for (let i = 1; i < pts.length - 1; i++) {
    if (chainages[i] > lo && chainages[i] < hi) {
      out.push({ ...pts[i] });
    }
  }
  out.push(interpolateAtChainage(pts, chainages, hi));
  if (!forward) out.reverse();
  return out;
}

/**
 * Closest distance (meters) and parametric positions (u on A, v on B) between two segments A(a0->a1) and B(b0->b1).
 */
function segmentToSegmentClosest(a0, a1, b0, b1) {
  const latMid = ((a0.lat + a1.lat + b0.lat + b1.lat) / 4.0) * DEG_TO_RAD;
  const mPerDegLon = 111412.84 * Math.cos(latMid);

  const ax0 = 0;
  const ay0 = 0;
  const ax1 = (a1.lon - a0.lon) * mPerDegLon;
  const ay1 = (a1.lat - a0.lat) * M_PER_DEG_LAT;
  const bx0 = (b0.lon - a0.lon) * mPerDegLon;
  const by0 = (b0.lat - a0.lat) * M_PER_DEG_LAT;
  const bx1 = (b1.lon - a0.lon) * mPerDegLon;
  const by1 = (b1.lat - a0.lat) * M_PER_DEG_LAT;

  const dax = ax1 - ax0;
  const day = ay1 - ay0;
  const dbx = bx1 - bx0;
  const dby = by1 - by0;

  // 1. Check exact 2D intersection
  const denom = dax * dby - day * dbx;
  if (Math.abs(denom) > 1e-12) {
    const qpx = bx0 - ax0;
    const qpy = by0 - ay0;
    const u = (qpx * dby - qpy * dbx) / denom;
    const v = (qpx * day - qpy * dax) / denom;
    if (u >= 0 && u <= 1 && v >= 0 && v <= 1) {
      return { dist: 0, u, v, exactCross: true };
    }
  }

  // 2. Otherwise closest distance is one of the 4 endpoint-to-segment projections
  function ptToSeg(px, py, sx0, sy0, sx1, sy1) {
    const dx = sx1 - sx0;
    const dy = sy1 - sy0;
    const lenSq = dx * dx + dy * dy;
    let t = 0;
    if (lenSq > 1e-12) {
      t = ((px - sx0) * dx + (py - sy0) * dy) / lenSq;
      if (t < 0) t = 0;
      else if (t > 1) t = 1;
    }
    const cx = sx0 + t * dx;
    const cy = sy0 + t * dy;
    return { dist: Math.hypot(px - cx, py - cy), t };
  }

  let best = { dist: Infinity, u: 0, v: 0, exactCross: false };

  const c1 = ptToSeg(ax0, ay0, bx0, by0, bx1, by1);
  if (c1.dist < best.dist) best = { dist: c1.dist, u: 0, v: c1.t, exactCross: false };

  const c2 = ptToSeg(ax1, ay1, bx0, by0, bx1, by1);
  if (c2.dist < best.dist) best = { dist: c2.dist, u: 1, v: c2.t, exactCross: false };

  const c3 = ptToSeg(bx0, by0, ax0, ay0, ax1, ay1);
  if (c3.dist < best.dist) best = { dist: c3.dist, u: c3.t, v: 0, exactCross: false };

  const c4 = ptToSeg(bx1, by1, ax0, ay0, ax1, ay1);
  if (c4.dist < best.dist) best = { dist: c4.dist, u: c4.t, v: 1, exactCross: false };

  return best;
}

/**
 * Find minimum distance between two cable polylines (used for error diagnostics when disconnected).
 */
function minCablePairDistance(cabA, cabB) {
  let bestDist = Infinity;
  // Subsample if huge to keep diagnostics fast
  const stepA = cabA.pts.length > 400 ? Math.ceil(cabA.pts.length / 400) : 1;
  const stepB = cabB.pts.length > 400 ? Math.ceil(cabB.pts.length / 400) : 1;

  for (let i = 0; i < cabA.pts.length - 1; i += stepA) {
    const a0 = cabA.pts[i];
    const a1 = cabA.pts[Math.min(i + stepA, cabA.pts.length - 1)];
    for (let j = 0; j < cabB.pts.length - 1; j += stepB) {
      const b0 = cabB.pts[j];
      const b1 = cabB.pts[Math.min(j + stepB, cabB.pts.length - 1)];
      const res = segmentToSegmentClosest(a0, a1, b0, b1);
      if (res.dist < bestDist) {
        bestDist = res.dist;
        if (bestDist === 0) return 0;
      }
    }
  }
  return bestDist;
}

/**
 * Find all junction contacts between cable A and cable B within `toleranceMeters`.
 * Clusters contacts within 25m along the cables so parallel corridors don't create redundant edges.
 */
function findCableIntersections(cabA, cabB, toleranceMeters) {
  const latMid = ((cabA.bbox.minLat + cabA.bbox.maxLat) / 2) * DEG_TO_RAD;
  const marginLat = (toleranceMeters + 5) / M_PER_DEG_LAT;
  const marginLon = (toleranceMeters + 5) / Math.max(1000, 111412.84 * Math.cos(latMid));

  if (!bboxOverlap(cabA.bbox, cabB.bbox, marginLat, marginLon)) {
    return [];
  }

  const rawContacts = [];
  for (let i = 0; i < cabA.pts.length - 1; i++) {
    const a0 = cabA.pts[i];
    const a1 = cabA.pts[i + 1];
    const aMinLat = Math.min(a0.lat, a1.lat);
    const aMaxLat = Math.max(a0.lat, a1.lat);
    const aMinLon = Math.min(a0.lon, a1.lon);
    const aMaxLon = Math.max(a0.lon, a1.lon);

    if (
      aMinLat - marginLat > cabB.bbox.maxLat ||
      aMaxLat + marginLat < cabB.bbox.minLat ||
      aMinLon - marginLon > cabB.bbox.maxLon ||
      aMaxLon + marginLon < cabB.bbox.minLon
    ) {
      continue;
    }

    const segLenA = cabA.chainages[i + 1] - cabA.chainages[i];

    for (let j = 0; j < cabB.pts.length - 1; j++) {
      const b0 = cabB.pts[j];
      const b1 = cabB.pts[j + 1];
      const bMinLat = Math.min(b0.lat, b1.lat);
      const bMaxLat = Math.max(b0.lat, b1.lat);
      const bMinLon = Math.min(b0.lon, b1.lon);
      const bMaxLon = Math.max(b0.lon, b1.lon);

      if (
        aMinLat - marginLat > bMaxLat ||
        aMaxLat + marginLat < bMinLat ||
        aMinLon - marginLon > bMaxLon ||
        aMaxLon + marginLon < bMinLon
      ) {
        continue;
      }

      const res = segmentToSegmentClosest(a0, a1, b0, b1);
      if (res.dist <= toleranceMeters) {
        const segLenB = cabB.chainages[j + 1] - cabB.chainages[j];
        const chA = cabA.chainages[i] + res.u * segLenA;
        const chB = cabB.chainages[j] + res.v * segLenB;
        rawContacts.push({
          cabAIdx: cabA.idx,
          cabBIdx: cabB.idx,
          chA,
          chB,
          dist: res.dist,
          exactCross: res.exactCross,
        });
      }
    }
  }

  if (rawContacts.length === 0) return [];

  // Cluster contacts within 25m along both cables, keeping best (minimum dist) per cluster
  rawContacts.sort((x, y) => x.dist - y.dist);
  const clustered = [];
  for (const c of rawContacts) {
    const nearExisting = clustered.find(
      (k) => Math.abs(k.chA - c.chA) <= 25 && Math.abs(k.chB - c.chB) <= 25
    );
    if (!nearExisting) {
      const coord = interpolateAtChainage(cabA.pts, cabA.chainages, c.chA);
      clustered.push({ ...c, coord });
    }
  }
  return clustered;
}

/**
 * Min-heap priority queue for Dijkstra.
 */
class MinHeap {
  constructor() {
    this.data = [];
  }
  push(item) {
    this.data.push(item);
    let i = this.data.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this.data[p].dist <= this.data[i].dist) break;
      [this.data[p], this.data[i]] = [this.data[i], this.data[p]];
      i = p;
    }
  }
  pop() {
    if (this.data.length === 0) return null;
    const top = this.data[0];
    const last = this.data.pop();
    if (this.data.length > 0) {
      this.data[0] = last;
      let i = 0;
      const n = this.data.length;
      while (true) {
        let smallest = i;
        const l = 2 * i + 1;
        const r = 2 * i + 2;
        if (l < n && this.data[l].dist < this.data[smallest].dist) smallest = l;
        if (r < n && this.data[r].dist < this.data[smallest].dist) smallest = r;
        if (smallest === i) break;
        [this.data[i], this.data[smallest]] = [this.data[smallest], this.data[i]];
        i = smallest;
      }
    }
    return top;
  }
  get size() {
    return this.data.length;
  }
}

function runDijkstra(adj, nodeCount, startNodeIds) {
  const dist = new Float64Array(nodeCount).fill(Infinity);
  const prevNode = new Int32Array(nodeCount).fill(-1);
  const prevEdge = new Array(nodeCount).fill(null);
  const pq = new MinHeap();

  for (const sId of startNodeIds) {
    dist[sId] = 0;
    pq.push({ node: sId, dist: 0 });
  }

  while (pq.size > 0) {
    const { node: u, dist: d } = pq.pop();
    if (d > dist[u]) continue;
    const edges = adj[u];
    for (let i = 0; i < edges.length; i++) {
      const e = edges[i];
      const nd = d + e.weight;
      if (nd < dist[e.to]) {
        dist[e.to] = nd;
        prevNode[e.to] = u;
        prevEdge[e.to] = e;
        pq.push({ node: e.to, dist: nd });
      }
    }
  }

  return { dist, prevNode, prevEdge };
}

function csvEscape(val) {
  const str = String(val ?? '');
  if (/[",\r\n]/.test(str)) return `"${str.replace(/"/g, '""')}"`;
  return str;
}

function escapeXml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function round6(n) {
  return Math.round(n * 1e6) / 1e6;
}

/**
 * Lightly simplify polyline coordinates for compact map rendering without altering calculation precision.
 */
function simplifyCoordsForMap(pts, maxPts = 140) {
  if (!pts || pts.length === 0) return [];
  if (pts.length <= maxPts) {
    return pts.map((p) => [round6(p.lat), round6(p.lon)]);
  }
  const out = [[round6(pts[0].lat), round6(pts[0].lon)]];
  const step = (pts.length - 1) / (maxPts - 1);
  for (let k = 1; k < maxPts - 1; k++) {
    const p = pts[Math.round(k * step)];
    out.push([round6(p.lat), round6(p.lon)]);
  }
  const last = pts[pts.length - 1];
  out.push([round6(last.lat), round6(last.lon)]);
  return out;
}

/**
 * Cluster nearby intersections (within ~30m) and cap count for smooth map display.
 */
function buildMapIntersections(intersections, maxCount = 400) {
  const out = [];
  // Prioritize cross-file junctions first
  const ordered = [...intersections].sort((a, b) => {
    if (a.crossFile !== b.crossFile) return a.crossFile ? -1 : 1;
    return a.gapMeters - b.gapMeters;
  });
  for (const ix of ordered) {
    if (out.length >= maxCount) break;
    const tooClose = out.some(
      (k) =>
        Math.abs(k.lat - ix.coord.lat) < 0.00025 &&
        Math.abs(k.lon - ix.coord.lon) < 0.00025
    );
    if (tooClose) continue;
    out.push({
      lat: round6(ix.coord.lat),
      lon: round6(ix.coord.lon),
      cableAName: ix.cableAName,
      cableBName: ix.cableBName,
      fileA: ix.fileA,
      fileB: ix.fileB,
      gapMeters: ix.gapMeters,
      crossFile: ix.crossFile,
    });
  }
  return out;
}

function round1(n) {
  return Math.round(n * 10) / 10;
}

function round2(n) {
  return Math.round(n * 100) / 100;
}

function buildMapCables(allCables, cableEnrichedMap = null) {
  const maxPtsPerCable = allCables.length > 250 ? 220 : 600;
  return allCables.map((c) => {
    const enr = cableEnrichedMap ? cableEnrichedMap.get(c.idx) : null;
    return {
      idx: c.idx,
      name: c.name,
      sourceFile: c.sourceFile,
      length2D: c.length2D,
      nominalLengthMeters: c.nominalLengthMeters ?? null,
      geoLengthM: enr ? enr.geoLengthM : c.length2D,
      slackSpareM: enr ? enr.slackSpareM : 0,
      extraSpareM: enr ? enr.extraSpareM : 0,
      opticalLengthM: enr ? enr.opticalLengthM : c.length2D,
      slacks: enr ? enr.slacks : [],
      jointClosures: enr ? enr.jointClosures : [],
      coords: simplifyCoordsForMap(c.pts, maxPtsPerCable),
    };
  });
}

const ROUTE_COLORS = [
  'fff8bd38', // cyan
  'ff80de4a', // green
  'ff15ccfa', // yellow
  'ff3c92fb', // orange
  'ffb672f4', // magenta
  'fffa8ba7', // purple
  'ff7171f8', // red
  'ffbfd42d', // teal
];

async function buildRoutesKmzBuffer(olts, results, intersections) {
  const styleBlocks = ROUTE_COLORS.map(
    (kmlColor, idx) => `
    <Style id="route_style_${idx}">
      <LineStyle><color>${kmlColor}</color><width>4</width></LineStyle>
    </Style>`
  ).join('');

  const oltPlacemarks = olts
    .map(
      (o) => `
      <Placemark>
        <name>${escapeXml(o.name)}</name>
        <description>${escapeXml(`File: ${o.sourceFile}`)}</description>
        <styleUrl>#olt_pin</styleUrl>
        <Point><coordinates>${o.coord.lon},${o.coord.lat},0</coordinates></Point>
      </Placemark>`
    )
    .join('');

  const fdtPlacemarks = results
    .map(
      (r) => `
      <Placemark>
        <name>${escapeXml(r.fdtName)}</name>
        <description>${escapeXml(
          r.connected
            ? `OLT: ${r.oltName} | Jarak: ${r.distanceMeters} m (${r.distanceKm} km) | Jalur: ${r.routeSummary}`
            : `TERPUTUS: ${r.reason}`
        )}</description>
        <styleUrl>${r.connected ? '#fdt_ok_pin' : '#fdt_err_pin'}</styleUrl>
        <Point><coordinates>${r.fdtCoord.lon},${r.fdtCoord.lat},0</coordinates></Point>
      </Placemark>`
    )
    .join('');

  const routePlacemarks = results
    .filter((r) => r.connected && r.pathCoords && r.pathCoords.length >= 2)
    .map((r, idx) => {
      const coordStr = r.pathCoords.map((p) => `${p.lon},${p.lat},0`).join(' ');
      return `
      <Placemark>
        <name>${escapeXml(`${r.oltName} -> ${r.fdtName} (${r.distanceMeters} m)`)}</name>
        <description>${escapeXml(r.routeSummary)}</description>
        <styleUrl>#route_style_${idx % ROUTE_COLORS.length}</styleUrl>
        <LineString><tessellate>1</tessellate><coordinates>${coordStr}</coordinates></LineString>
      </Placemark>`;
    })
    .join('');

  const junctionPlacemarks = intersections
    .map(
      (ix, idx) => `
      <Placemark>
        <name>${escapeXml(`Persilangan-${idx + 1}`)}</name>
        <description>${escapeXml(
          `${ix.cableAName} (${ix.fileA}) <-> ${ix.cableBName} (${ix.fileB}) | Celah: ${ix.gapMeters} m`
        )}</description>
        <styleUrl>#junction_pin</styleUrl>
        <Point><coordinates>${ix.coord.lon},${ix.coord.lat},0</coordinates></Point>
      </Placemark>`
    )
    .join('');

  const kml = `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2">
  <Document>
    <name>Jalur OLT ke FDT — KMZPro</name>
    <Style id="olt_pin">
      <IconStyle><color>ff00a5ff</color><scale>1.3</scale><Icon><href>http://maps.google.com/mapfiles/kml/shapes/star.png</href></Icon></IconStyle>
    </Style>
    <Style id="fdt_ok_pin">
      <IconStyle><color>ff5ee222</color><scale>1.1</scale><Icon><href>http://maps.google.com/mapfiles/kml/shapes/placemark_circle.png</href></Icon></IconStyle>
    </Style>
    <Style id="fdt_err_pin">
      <IconStyle><color>ff4444ef</color><scale>1.1</scale><Icon><href>http://maps.google.com/mapfiles/kml/shapes/caution.png</href></Icon></IconStyle>
    </Style>
    <Style id="junction_pin">
      <IconStyle><color>ff15ccfa</color><scale>0.9</scale><Icon><href>http://maps.google.com/mapfiles/kml/shapes/target.png</href></Icon></IconStyle>
    </Style>
    ${styleBlocks}
    <Folder><name>OLT</name>${oltPlacemarks}</Folder>
    <Folder><name>FDT</name>${fdtPlacemarks}</Folder>
    <Folder><name>JALUR OLT KE FDT</name>${routePlacemarks}</Folder>
    <Folder><name>TITIK PERSILANGAN KABEL</name>${junctionPlacemarks}</Folder>
  </Document>
</kml>`;

  const zip = new JSZip();
  zip.file('doc.kml', kml);
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}

function buildCsvBuffer(results) {
  const header = [
    'NO',
    'OLT',
    'FILE OLT',
    'FDT',
    'CLUSTER / FILE FDT',
    'STATUS',
    'JARAK JALUR (m)',
    'JARAK (km)',
    'JUMLAH PERSILANGAN',
    'SNAP OLT (m)',
    'SNAP FDT (m)',
    'RINCIAN JALUR KABEL / ALASAN ERROR',
  ];
  const lines = [header.join(',')];
  results.forEach((r, idx) => {
    lines.push(
      [
        idx + 1,
        csvEscape(r.oltName || '-'),
        csvEscape(r.oltFile || '-'),
        csvEscape(r.fdtName),
        csvEscape(r.fdtFile),
        csvEscape(r.connected ? 'TERHUBUNG' : 'TERPUTUS'),
        r.connected ? r.distanceMeters : '',
        r.connected ? r.distanceKm : '',
        r.connected ? r.junctionCount : 0,
        r.oltSnapMeters ?? '',
        r.fdtSnapMeters ?? '',
        csvEscape(r.connected ? r.routeSummary : r.reason),
      ].join(',')
    );
  });
  return Buffer.from('\uFEFF' + lines.join('\n'), 'utf8');
}

/**
 * Compute shortest cable-route distances from OLT(s) to FDT(s) across multiple KMZ/KML files.
 */
async function calculateOltToFdt(files, options = {}) {
  if (!files || files.length === 0) {
    throw new Error('Unggah minimal 1 file KMZ/KML.');
  }

  const intersectionTolerance =
    Number.isFinite(options.intersectionTolerance) && options.intersectionTolerance >= 0
      ? options.intersectionTolerance
      : 15.0;
  const deviceSnapMeters =
    Number.isFinite(options.deviceSnapMeters) && options.deviceSnapMeters > 0
      ? options.deviceSnapMeters
      : 50.0;

  let allOlts = [];
  let allFdts = [];
  let allSlacks = [];
  let allJointClosures = [];
  const allPoles = [];
  const allCables = [];
  const fileSummaries = [];

  for (const f of files) {
    const parsed = await parseNetworkFile(f.buffer, f.originalname);
    allOlts.push(...parsed.olts);
    allFdts.push(...parsed.fdts);
    allSlacks.push(...parsed.slacks);
    allJointClosures.push(...parsed.jointClosures);
    if (allPoles.length < 12000) {
      for (const p of parsed.poles) {
        if (allPoles.length >= 12000) break;
        allPoles.push([p.lat, p.lon, p.name]);
      }
    }
    for (const c of parsed.cables) {
      allCables.push({
        ...c,
        idx: allCables.length,
        chainages: buildChainages(c.pts),
        bbox: computeBbox(c.pts),
      });
    }
    fileSummaries.push({
      filename: f.originalname,
      clusterName: parsed.clusterName,
      oltCount: parsed.olts.length,
      fdtCount: parsed.fdts.length,
      cableCount: parsed.cables.length,
      folderSample: Array.from(parsed.folderNames).slice(0, 12),
      pointSample: parsed.samplePointNames.slice(0, 10),
    });
  }

  allOlts = deduplicatePoints(allOlts);
  allFdts = deduplicatePoints(allFdts);
  allSlacks = deduplicatePoints(allSlacks, 3.0);
  allJointClosures = deduplicatePoints(allJointClosures, 3.0);

  const reasons = [];

  // Early structural error checks
  if (allCables.length === 0) {
    reasons.push(
      'Tidak ditemukan garis jalur kabel (LineString) di luar folder BOUNDARY / DROP / SLING pada seluruh file yang diunggah.'
    );
  }
  if (allOlts.length === 0) {
    reasons.push(
      'Titik OLT tidak ditemukan. Pastikan ada Placemark Point/Polygon di dalam folder bernama "OLT" / "POP" / "STO" atau nama Placemark mengandung kata "OLT" (contoh: OLT BALUN).'
    );
  }
  if (allFdts.length === 0) {
    reasons.push(
      'Titik FDT tidak ditemukan. Pastikan ada Placemark Point/Polygon di dalam folder bernama "FDT" / "ODC" atau nama Placemark mengandung kata "FDT" (contoh: FDT-01).'
    );
  }

  if (reasons.length > 0) {
    for (const fsItem of fileSummaries) {
      const fList = fsItem.folderSample.length > 0 ? fsItem.folderSample.join(', ') : '(tidak ada folder)';
      const pList = fsItem.pointSample.length > 0 ? fsItem.pointSample.join(', ') : '(tidak ada titik non-pole)';
      reasons.push(
        `Info file "${fsItem.filename}": ${fsItem.cableCount} jalur kabel, folder terbaca: ${fList} | contoh titik terbaca: ${pList}.`
      );
    }
    const errorHeadline =
      allCables.length === 0
        ? 'Tidak ditemukan jalur kabel pada file KMZ/KML yang diunggah.'
        : allOlts.length === 0 && allFdts.length === 0
        ? 'Titik OLT dan FDT tidak ditemukan pada file yang diunggah.'
        : allOlts.length === 0
        ? 'Titik OLT tidak ditemukan pada file yang diunggah.'
        : 'Titik FDT tidak ditemukan pada file yang diunggah.';

    return {
      ok: false,
      error: errorHeadline,
      reasons,
      summary: {
        fileCount: files.length,
        oltCount: allOlts.length,
        fdtCount: allFdts.length,
        connectedCount: 0,
        disconnectedCount: allFdts.length,
        cableCount: allCables.length,
        intersectionCount: 0,
        crossFileIntersectionCount: 0,
        intersectionTolerance,
        deviceSnapMeters,
        minDistanceMeters: null,
        maxDistanceMeters: null,
        avgDistanceMeters: null,
      },
      fileSummaries,
      olts: allOlts.map((o) => ({ name: o.name, sourceFile: o.sourceFile })),
      intersections: [],
      results: [],
      mapData: {
        cables: buildMapCables(allCables),
        olts: allOlts.map((o) => ({
          name: o.name,
          sourceFile: o.sourceFile,
          lat: round6(o.coord.lat),
          lon: round6(o.coord.lon),
        })),
        fdts: allFdts.map((f) => ({
          fdtName: f.name,
          fdtFile: f.sourceFile,
          connected: false,
          lat: round6(f.coord.lat),
          lon: round6(f.coord.lon),
          reason: errorHeadline,
        })),
        intersections: [],
        poles: allPoles,
        slacks: [],
        jointClosures: [],
      },
      csvBuffer: buildCsvBuffer([]),
      kmzBuffer: null,
    };
  }

  // 1. Find all cable-to-cable intersections within tolerance
  const intersections = [];
  for (let i = 0; i < allCables.length; i++) {
    for (let j = i + 1; j < allCables.length; j++) {
      const contacts = findCableIntersections(allCables[i], allCables[j], intersectionTolerance);
      for (const ct of contacts) {
        intersections.push({
          ...ct,
          cableAName: allCables[i].name,
          cableBName: allCables[j].name,
          fileA: allCables[i].sourceFile,
          fileB: allCables[j].sourceFile,
          gapMeters: Math.round(ct.dist * 10) / 10,
          crossFile: allCables[i].sourceFile !== allCables[j].sourceFile,
        });
      }
    }
  }

  const crossFileIntersectionCount = intersections.filter((x) => x.crossFile).length;

  // 2. Project OLTs and FDTs onto cables
  function projectDeviceToCables(coord) {
    let bestDist = Infinity;
    let bestCableIdx = -1;
    const matches = [];
    for (const cab of allCables) {
      const pr = pointToLineProj(coord, cab.pts);
      if (pr.dist < bestDist) {
        bestDist = pr.dist;
        bestCableIdx = cab.idx;
      }
      if (pr.dist <= deviceSnapMeters) {
        matches.push({ cabIdx: cab.idx, chainage: pr.chainage, dist: pr.dist });
      }
    }
    matches.sort((a, b) => a.dist - b.dist);
    // Keep matches close to the nearest cable so pins at junctions connect to intersecting cables
    const threshold = matches.length > 0 ? Math.min(deviceSnapMeters, matches[0].dist + Math.max(intersectionTolerance, 10)) : 0;
    const kept = matches.filter((m) => m.dist <= threshold);
    return {
      bestDist: Math.round(bestDist * 10) / 10,
      bestCableIdx,
      matches: kept,
    };
  }

  const oltProjections = allOlts.map((o) => projectDeviceToCables(o.coord));
  const fdtProjections = allFdts.map((f) => projectDeviceToCables(f.coord));

  // 3. Build cable network graph
  // Split chainages per cable
  const splitSets = allCables.map((c) => [0, c.chainages[c.chainages.length - 1]]);

  for (const ix of intersections) {
    splitSets[ix.cabAIdx].push(ix.chA);
    splitSets[ix.cabBIdx].push(ix.chB);
  }
  for (const op of oltProjections) {
    for (const m of op.matches) splitSets[m.cabIdx].push(m.chainage);
  }
  for (const fp of fdtProjections) {
    for (const m of fp.matches) splitSets[m.cabIdx].push(m.chainage);
  }

  const cableNodes = []; // per cable: [{ chainage, nodeId }]
  const nodeMeta = []; // nodeId -> { cabIdx, chainage }
  const adj = [];

  function addNode(cabIdx, chainage) {
    const id = nodeMeta.length;
    nodeMeta.push({ cabIdx, chainage });
    adj.push([]);
    return id;
  }

  function findCableNode(cabIdx, targetCh) {
    const arr = cableNodes[cabIdx];
    let bestId = arr[0].nodeId;
    let bestDiff = Infinity;
    for (const item of arr) {
      const diff = Math.abs(item.chainage - targetCh);
      if (diff < bestDiff) {
        bestDiff = diff;
        bestId = item.nodeId;
      }
    }
    return bestId;
  }

  for (let cIdx = 0; cIdx < allCables.length; cIdx++) {
    const sorted = splitSets[cIdx].sort((a, b) => a - b);
    const dedup = [];
    for (const ch of sorted) {
      if (dedup.length === 0 || ch - dedup[dedup.length - 1] > 0.1) {
        dedup.push(ch);
      }
    }
    const nodes = dedup.map((ch) => ({ chainage: ch, nodeId: addNode(cIdx, ch) }));
    cableNodes.push(nodes);

    for (let k = 0; k < nodes.length - 1; k++) {
      const u = nodes[k].nodeId;
      const v = nodes[k + 1].nodeId;
      const w = nodes[k + 1].chainage - nodes[k].chainage;
      adj[u].push({ to: v, weight: w, kind: 'cable', cabIdx: cIdx, chFrom: nodes[k].chainage, chTo: nodes[k + 1].chainage });
      adj[v].push({ to: u, weight: w, kind: 'cable', cabIdx: cIdx, chFrom: nodes[k + 1].chainage, chTo: nodes[k].chainage });
    }
  }

  // Add junction edges between intersecting cables
  for (let ixIdx = 0; ixIdx < intersections.length; ixIdx++) {
    const ix = intersections[ixIdx];
    const u = findCableNode(ix.cabAIdx, ix.chA);
    const v = findCableNode(ix.cabBIdx, ix.chB);
    adj[u].push({ to: v, weight: 0, kind: 'junction', ixIdx });
    adj[v].push({ to: u, weight: 0, kind: 'junction', ixIdx });
  }

  // 4. Run Dijkstra from each OLT that is snapped to at least one cable
  const dijkstraByOlt = allOlts.map((olt, oIdx) => {
    const proj = oltProjections[oIdx];
    if (proj.matches.length === 0) return null;
    const startNodes = proj.matches.map((m) => findCableNode(m.cabIdx, m.chainage));
    return runDijkstra(adj, nodeMeta.length, startNodes);
  });

  // Helper: find closest gap between cables reachable from OLT(s) and a target cable set
  const oltReachableCableSet = new Set();
  for (let oIdx = 0; oIdx < allOlts.length; oIdx++) {
    const dRes = dijkstraByOlt[oIdx];
    if (!dRes) continue;
    for (let nId = 0; nId < nodeMeta.length; nId++) {
      if (Number.isFinite(dRes.dist[nId])) {
        oltReachableCableSet.add(nodeMeta[nId].cabIdx);
      }
    }
  }

  function findClosestGapBetweenCableSets(setA, setB) {
    let best = null;
    for (const idxA of setA) {
      for (const idxB of setB) {
        if (idxA === idxB) continue;
        const d = minCablePairDistance(allCables[idxA], allCables[idxB]);
        if (!best || d < best.dist) {
          best = {
            dist: Math.round(d * 10) / 10,
            cabA: allCables[idxA],
            cabB: allCables[idxB],
          };
        }
      }
    }
    return best;
  }

  // Connected components of cables (via intersections) for precise gap diagnostics
  const cableComp = new Int32Array(allCables.length).fill(-1);
  const compCables = [];
  const cableAdj = Array.from({ length: allCables.length }, () => []);
  for (const ix of intersections) {
    cableAdj[ix.cabAIdx].push(ix.cabBIdx);
    cableAdj[ix.cabBIdx].push(ix.cabAIdx);
  }
  for (let i = 0; i < allCables.length; i++) {
    if (cableComp[i] !== -1) continue;
    const cid = compCables.length;
    const members = [];
    const stack = [i];
    cableComp[i] = cid;
    while (stack.length > 0) {
      const cur = stack.pop();
      members.push(cur);
      for (const nxt of cableAdj[cur]) {
        if (cableComp[nxt] === -1) {
          cableComp[nxt] = cid;
          stack.push(nxt);
        }
      }
    }
    compCables.push(members);
  }

  // Precompute per-cable full geo length and unlocated spare (FTTHMap FiberRouteAnalyzer logic)
  const locatedSlackPerCable = new Float64Array(allCables.length);
  for (const slack of allSlacks) {
    let bestCabIdx = -1;
    let bestDist = Infinity;
    for (const cab of allCables) {
      const pr = pointToLineProj(slack.coord, cab.pts);
      if (pr.dist <= MAX_COMPONENT_MATCH_DISTANCE_M && pr.dist < bestDist) {
        bestDist = pr.dist;
        bestCabIdx = cab.idx;
      }
    }
    if (bestCabIdx !== -1) {
      locatedSlackPerCable[bestCabIdx] += slack.spareMeters;
    }
  }

  const cableStats = allCables.map((cab) => {
    const totalGeoLengthM = cab.chainages[cab.chainages.length - 1] || 0;
    let unlocatedSpareM = 0;
    if (cab.nominalLengthMeters != null && cab.nominalLengthMeters > 0) {
      unlocatedSpareM = Math.max(
        0,
        cab.nominalLengthMeters - totalGeoLengthM - locatedSlackPerCable[cab.idx]
      );
      if (unlocatedSpareM <= 1.0) unlocatedSpareM = 0;
    }
    return { totalGeoLengthM, unlocatedSpareM };
  });

  function matchComponentToSegments(coord, segments) {
    let bestMatch = null;
    for (let segIdx = 0; segIdx < segments.length; segIdx++) {
      const seg = segments[segIdx];
      if (!seg.pts || seg.pts.length < 2) continue;
      const projKept = pointToLineProj(coord, seg.pts);
      const projFull = pointToLineProj(coord, allCables[seg.cabIdx].pts);
      if (
        projKept.dist <= MAX_COMPONENT_MATCH_DISTANCE_M &&
        projKept.dist - projFull.dist <= 10.0
      ) {
        if (!bestMatch || projKept.dist < bestMatch.dist) {
          bestMatch = {
            segmentIndex: segIdx,
            dist: projKept.dist,
            offsetM: projKept.chainage,
          };
        }
      }
    }
    return bestMatch;
  }

  function enrichSegmentsWithSparesAndComponents(rawSegments) {
    const segmentSlacks = rawSegments.map(() => []);
    const segmentJointClosures = rawSegments.map(() => []);

    for (const slack of allSlacks) {
      const best = matchComponentToSegments(slack.coord, rawSegments);
      if (best) {
        segmentSlacks[best.segmentIndex].push({
          name: slack.name || 'Slack',
          lat: round6(slack.coord.lat),
          lon: round6(slack.coord.lon),
          spareMeters: slack.spareMeters,
          geoOffsetM: round2(best.offsetM),
        });
      }
    }

    for (const jc of allJointClosures) {
      const best = matchComponentToSegments(jc.coord, rawSegments);
      if (best) {
        segmentJointClosures[best.segmentIndex].push({
          name: jc.name || 'JC',
          lat: round6(jc.coord.lat),
          lon: round6(jc.coord.lon),
          geoOffsetM: round2(best.offsetM),
        });
      }
    }

    return rawSegments.map((seg, segIdx) => {
      const slacks = segmentSlacks[segIdx].sort((a, b) => a.geoOffsetM - b.geoOffsetM);
      const jointClosures = segmentJointClosures[segIdx].sort((a, b) => a.geoOffsetM - b.geoOffsetM);
      const stats = cableStats[seg.cabIdx];
      const extraSpareM =
        stats && stats.totalGeoLengthM > 0
          ? stats.unlocatedSpareM * (seg.geoLengthM / stats.totalGeoLengthM)
          : 0.0;
      const slackSpareM = slacks.reduce((sum, s) => sum + s.spareMeters, 0);
      const opticalLengthM = seg.geoLengthM + slackSpareM + extraSpareM;

      return {
        cabIdx: seg.cabIdx,
        cableName: seg.cableName,
        sourceFile: seg.sourceFile,
        geoLengthM: round1(seg.geoLengthM),
        slackSpareM: round1(slackSpareM),
        extraSpareM: round1(extraSpareM),
        opticalLengthM: round1(opticalLengthM),
        gapBeforeM: round1(seg.gapBeforeM),
        slacks,
        jointClosures,
        points: simplifyCoordsForMap(seg.pts, 1200),
      };
    });
  }

  // 5. Evaluate every FDT against all OLTs, picking shortest connected route
  const results = [];

  for (let fIdx = 0; fIdx < allFdts.length; fIdx++) {
    const fdt = allFdts[fIdx];
    const fProj = fdtProjections[fIdx];

    let bestSolution = null;

    if (fProj.matches.length > 0) {
      for (let oIdx = 0; oIdx < allOlts.length; oIdx++) {
        const dRes = dijkstraByOlt[oIdx];
        if (!dRes) continue;
        for (const fm of fProj.matches) {
          const targetNodeId = findCableNode(fm.cabIdx, fm.chainage);
          const distVal = dRes.dist[targetNodeId];
          if (Number.isFinite(distVal) && (!bestSolution || distVal < bestSolution.distVal)) {
            bestSolution = {
              oIdx,
              dRes,
              targetNodeId,
              distVal,
              fdtSnapMeters: Math.round(fm.dist * 10) / 10,
              oltSnapMeters: oltProjections[oIdx].bestDist,
            };
          }
        }
      }
    }

    if (bestSolution) {
      const { oIdx, dRes, targetNodeId, distVal, fdtSnapMeters, oltSnapMeters } = bestSolution;
      const olt = allOlts[oIdx];

      // Reconstruct path segments & coordinates
      const edgeChain = [];
      let cur = targetNodeId;
      while (dRes.prevNode[cur] !== -1) {
        edgeChain.push(dRes.prevEdge[cur]);
        cur = dRes.prevNode[cur];
      }
      edgeChain.reverse();

      const cableSteps = [];
      const rawSegments = [];
      const pathCoords = [];
      let junctionCount = 0;

      for (const edge of edgeChain) {
        if (edge.kind === 'junction') {
          junctionCount += 1;
          continue;
        }
        const cab = allCables[edge.cabIdx];
        const segPts = slicePolyline(cab.pts, cab.chainages, edge.chFrom, edge.chTo);
        const segPtsForMerged = [...segPts];

        if (pathCoords.length > 0 && segPts.length > 0) {
          const prevPt = pathCoords[pathCoords.length - 1];
          if (distMeters(prevPt, segPts[0]) < 0.2) {
            segPts.shift();
          }
        }
        pathCoords.push(...segPts);

        const lastStep = cableSteps[cableSteps.length - 1];
        if (lastStep && lastStep.cabIdx === edge.cabIdx) {
          lastStep.meters += edge.weight;
        } else {
          cableSteps.push({
            cabIdx: edge.cabIdx,
            cableName: cab.name,
            sourceFile: cab.sourceFile,
            meters: edge.weight,
          });
        }

        const lastRawSeg = rawSegments[rawSegments.length - 1];
        if (
          lastRawSeg &&
          lastRawSeg.cabIdx === edge.cabIdx &&
          lastRawSeg.pts.length > 0 &&
          segPtsForMerged.length > 0 &&
          distMeters(lastRawSeg.pts[lastRawSeg.pts.length - 1], segPtsForMerged[0]) <= 1.0
        ) {
          lastRawSeg.pts.push(...segPtsForMerged.slice(1));
          lastRawSeg.geoLengthM = lineLengthMeters(lastRawSeg.pts);
        } else if (segPtsForMerged.length >= 2 && edge.weight > 0) {
          rawSegments.push({
            cabIdx: edge.cabIdx,
            cableName: cab.name,
            sourceFile: cab.sourceFile,
            pts: segPtsForMerged,
            geoLengthM: lineLengthMeters(segPtsForMerged),
            gapBeforeM: 0,
          });
        }
      }

      for (let sIdx = 0; sIdx < rawSegments.length; sIdx++) {
        const refPt =
          sIdx === 0
            ? olt.coord
            : rawSegments[sIdx - 1].pts[rawSegments[sIdx - 1].pts.length - 1];
        rawSegments[sIdx].gapBeforeM = distMeters(refPt, rawSegments[sIdx].pts[0]);
      }

      const enrichedSegments = enrichSegmentsWithSparesAndComponents(rawSegments);
      const endpointGapM =
        enrichedSegments.length > 0 ? enrichedSegments[0].gapBeforeM : oltSnapMeters;
      const lastRaw = rawSegments[rawSegments.length - 1];
      const targetGapM =
        lastRaw && lastRaw.pts.length > 0
          ? round1(distMeters(lastRaw.pts[lastRaw.pts.length - 1], fdt.coord))
          : fdtSnapMeters;
      const maxConnectionGapM =
        enrichedSegments.length > 1
          ? Math.max(...enrichedSegments.slice(1).map((s) => s.gapBeforeM))
          : 0;
      const slackCount = enrichedSegments.reduce((sum, s) => sum + s.slacks.length, 0);
      const slackSpareM = round1(enrichedSegments.reduce((sum, s) => sum + s.slackSpareM, 0));
      const extraSpareM = round1(enrichedSegments.reduce((sum, s) => sum + s.extraSpareM, 0));
      const totalOpticalLengthM = round1(
        enrichedSegments.reduce((sum, s) => sum + s.opticalLengthM, 0)
      );

      const routeSummary =
        cableSteps.length > 0
          ? cableSteps
              .map((s) => `${s.cableName} (${Math.round(s.meters * 10) / 10} m)`)
              .join(' → ')
          : `${allCables[fProj.matches[0].cabIdx].name} (0 m)`;

      const distRounded = Math.round(distVal * 10) / 10;
      results.push({
        fdtName: fdt.name,
        fdtFile: fdt.sourceFile,
        clusterName: fdt.clusterName,
        fdtCoord: fdt.coord,
        oltName: olt.name,
        oltFile: olt.sourceFile,
        connected: true,
        distanceMeters: distRounded,
        distanceKm: Math.round((distRounded / 1000) * 1000) / 1000,
        opticalLengthMeters: totalOpticalLengthM,
        slackCount,
        slackSpareM,
        extraSpareM,
        endpointGapM: round1(endpointGapM),
        targetGapM,
        maxConnectionGapM: round1(maxConnectionGapM),
        junctionCount,
        oltSnapMeters,
        fdtSnapMeters,
        cableSteps: cableSteps.map((s) => ({
          cableName: s.cableName,
          sourceFile: s.sourceFile,
          meters: Math.round(s.meters * 10) / 10,
        })),
        segments: enrichedSegments,
        routeSummary,
        pathCoords,
        reason: '',
      });
    } else {
      // Determine exact failure reason for this FDT
      let reason = '';
      const snappedOlts = oltProjections.filter((p) => p.matches.length > 0);

      if (snappedOlts.length === 0) {
        const nearestOlt = allOlts[0];
        const p0 = oltProjections[0];
        const nearestCab = p0.bestCableIdx >= 0 ? allCables[p0.bestCableIdx] : null;
        reason = `Titik OLT "${nearestOlt.name}" (${nearestOlt.sourceFile}) tidak terhubung ke jalur kabel — jarak ke kabel terdekat${
          nearestCab ? ` "${nearestCab.name}"` : ''
        } adalah ${p0.bestDist} m (melebihi batas snap perangkat ${deviceSnapMeters} m).`;
      } else if (fProj.matches.length === 0) {
        const nearestCab = fProj.bestCableIdx >= 0 ? allCables[fProj.bestCableIdx] : null;
        reason = `Titik FDT "${fdt.name}" (${fdt.sourceFile}) tidak menempel pada jalur kabel — jarak ke kabel terdekat${
          nearestCab ? ` "${nearestCab.name}"` : ''
        } adalah ${fProj.bestDist} m (melebihi batas snap perangkat ${deviceSnapMeters} m).`;
      } else {
        // Both OLT and FDT are on cables, but their cable components don't intersect!
        const fdtCompId = cableComp[fProj.matches[0].cabIdx];
        const fdtCompSet = new Set(compCables[fdtCompId]);
        const gap = findClosestGapBetweenCableSets(oltReachableCableSet, fdtCompSet);
        if (gap) {
          reason = `Jalur kabel menuju FDT "${fdt.name}" tidak bersilangan / terputus dari jaringan kabel OLT. Celah terdekat adalah ${gap.dist} m antara kabel "${gap.cabA.name}" (${gap.cabA.sourceFile}) dan "${gap.cabB.name}" (${gap.cabB.sourceFile}) — melebihi toleransi persilangan ${intersectionTolerance} m.`;
        } else {
          reason = `Jalur kabel menuju FDT "${fdt.name}" tidak bersilangan dengan jalur kabel dari OLT (toleransi ${intersectionTolerance} m).`;
        }
      }

      results.push({
        fdtName: fdt.name,
        fdtFile: fdt.sourceFile,
        clusterName: fdt.clusterName,
        fdtCoord: fdt.coord,
        oltName: allOlts[0]?.name || '-',
        oltFile: allOlts[0]?.sourceFile || '-',
        connected: false,
        distanceMeters: null,
        distanceKm: null,
        junctionCount: 0,
        oltSnapMeters: oltProjections[0]?.bestDist ?? null,
        fdtSnapMeters: fProj.bestDist,
        cableSteps: [],
        routeSummary: '',
        pathCoords: [],
        reason,
      });
    }
  }

  // Sort results: connected first (by shortest distance), then disconnected
  results.sort((a, b) => {
    if (a.connected !== b.connected) return a.connected ? -1 : 1;
    if (a.connected && b.connected) return a.distanceMeters - b.distanceMeters;
    return a.fdtName.localeCompare(b.fdtName);
  });

  const connectedResults = results.filter((r) => r.connected);
  const disconnectedResults = results.filter((r) => !r.connected);

  // Build top-level error headline & detailed reasons if disconnected / no intersections
  let ok = disconnectedResults.length === 0 && connectedResults.length > 0;
  let errorHeadline = '';

  if (disconnectedResults.length > 0) {
    const snappedOlts = oltProjections.filter((p) => p.matches.length > 0);
    if (snappedOlts.length === 0) {
      errorHeadline = 'Titik OLT tidak menempel pada jalur kabel mana pun.';
      for (let i = 0; i < allOlts.length; i++) {
        const o = allOlts[i];
        const p = oltProjections[i];
        const cab = p.bestCableIdx >= 0 ? allCables[p.bestCableIdx] : null;
        reasons.push(
          `OLT "${o.name}" (${o.sourceFile}) berjarak ${p.bestDist} m dari kabel terdekat${
            cab ? ` "${cab.name}" (${cab.sourceFile})` : ''
          } — batas snap perangkat ${deviceSnapMeters} m.`
        );
      }
    } else if (connectedResults.length === 0 && intersections.length === 0 && allCables.length > 1) {
      errorHeadline = `Tidak ada jalur kabel yang bersilangan / terhubung (toleransi ≤ ${intersectionTolerance} m).`;
      // Find closest gap across distinct files (or distinct cables)
      let closestPair = null;
      for (let i = 0; i < allCables.length; i++) {
        for (let j = i + 1; j < allCables.length; j++) {
          if (files.length > 1 && allCables[i].sourceFile === allCables[j].sourceFile) continue;
          const d = minCablePairDistance(allCables[i], allCables[j]);
          if (!closestPair || d < closestPair.dist) {
            closestPair = { dist: Math.round(d * 10) / 10, cabA: allCables[i], cabB: allCables[j] };
          }
        }
      }
      if (!closestPair) {
        for (let i = 0; i < allCables.length; i++) {
          for (let j = i + 1; j < allCables.length; j++) {
            const d = minCablePairDistance(allCables[i], allCables[j]);
            if (!closestPair || d < closestPair.dist) {
              closestPair = { dist: Math.round(d * 10) / 10, cabA: allCables[i], cabB: allCables[j] };
            }
          }
        }
      }
      if (closestPair) {
        reasons.push(
          `Seluruh ${allCables.length} jalur kabel dari ${files.length} file tidak saling bersilangan. Celah terdekat adalah ${closestPair.dist} m antara kabel "${closestPair.cabA.name}" (${closestPair.cabA.sourceFile}) dan "${closestPair.cabB.name}" (${closestPair.cabB.sourceFile}).`
        );
      } else {
        reasons.push(
          `Tidak ditemukan titik persilangan antar kabel dalam toleransi ${intersectionTolerance} m.`
        );
      }
      reasons.push(
        'Solusi: Pastikan ujung/persimpangan kabel antar file KMZ saling bertemu di Google Earth, atau naikkan nilai "Toleransi Persilangan Kabel (m)" jika ada selisih kecil.'
      );
    } else if (connectedResults.length === 0) {
      errorHeadline = `Semua FDT (${disconnectedResults.length}) gagal terhubung ke jalur kabel OLT.`;
      const uniqueReasons = [...new Set(disconnectedResults.map((r) => r.reason))];
      reasons.push(...uniqueReasons.slice(0, 8));
    } else {
      errorHeadline = `${disconnectedResults.length} dari ${results.length} FDT tidak terhubung ke jalur kabel OLT.`;
      const uniqueReasons = [...new Set(disconnectedResults.map((r) => r.reason))];
      reasons.push(...uniqueReasons.slice(0, 8));
    }
  }

  const distances = connectedResults.map((r) => r.distanceMeters);
  const minDistanceMeters = distances.length > 0 ? Math.min(...distances) : null;
  const maxDistanceMeters = distances.length > 0 ? Math.max(...distances) : null;
  const avgDistanceMeters =
    distances.length > 0
      ? Math.round((distances.reduce((s, v) => s + v, 0) / distances.length) * 10) / 10
      : null;

  const csvBuffer = buildCsvBuffer(results);
  const kmzBuffer = await buildRoutesKmzBuffer(allOlts, results, intersections);

  const mapIntersections = buildMapIntersections(intersections, 400);

  // Enrich each individual cable for single-cable SOR comparison mode
  const cableEnrichedMap = new Map();
  for (const cab of allCables) {
    const geoLen = cab.chainages[cab.chainages.length - 1] || cab.length2D;
    const enriched = enrichSegmentsWithSparesAndComponents([
      {
        cabIdx: cab.idx,
        cableName: cab.name,
        sourceFile: cab.sourceFile,
        pts: cab.pts,
        geoLengthM: geoLen,
        gapBeforeM: 0,
      },
    ]);
    if (enriched.length > 0) {
      cableEnrichedMap.set(cab.idx, enriched[0]);
    }
  }

  return {
    ok,
    error: errorHeadline,
    reasons,
    summary: {
      fileCount: files.length,
      oltCount: allOlts.length,
      fdtCount: allFdts.length,
      connectedCount: connectedResults.length,
      disconnectedCount: disconnectedResults.length,
      cableCount: allCables.length,
      slackCount: allSlacks.length,
      jointClosureCount: allJointClosures.length,
      intersectionCount: intersections.length,
      crossFileIntersectionCount,
      intersectionTolerance,
      deviceSnapMeters,
      minDistanceMeters,
      maxDistanceMeters,
      avgDistanceMeters,
    },
    fileSummaries,
    olts: allOlts.map((o) => ({ name: o.name, sourceFile: o.sourceFile })),
    intersections: mapIntersections.map((ix, idx) => ({
      no: idx + 1,
      cableAName: ix.cableAName,
      fileA: ix.fileA,
      cableBName: ix.cableBName,
      fileB: ix.fileB,
      gapMeters: ix.gapMeters,
      crossFile: ix.crossFile,
    })),
    results: results.map(({ pathCoords, fdtCoord, ...rest }) => ({
      ...rest,
      fdtLat: round6(fdtCoord.lat),
      fdtLon: round6(fdtCoord.lon),
      routeCoords: simplifyCoordsForMap(pathCoords, 220),
    })),
    mapData: {
      cables: buildMapCables(allCables, cableEnrichedMap),
      olts: allOlts.map((o) => ({
        name: o.name,
        sourceFile: o.sourceFile,
        lat: round6(o.coord.lat),
        lon: round6(o.coord.lon),
      })),
      intersections: mapIntersections,
      poles: allPoles,
      slacks: allSlacks.slice(0, 4000).map((s) => ({
        name: s.name,
        sourceFile: s.sourceFile,
        spareMeters: s.spareMeters,
        lat: round6(s.coord.lat),
        lon: round6(s.coord.lon),
      })),
      jointClosures: allJointClosures.slice(0, 4000).map((jc) => ({
        name: jc.name,
        sourceFile: jc.sourceFile,
        lat: round6(jc.coord.lat),
        lon: round6(jc.coord.lon),
      })),
    },
    csvBuffer,
    kmzBuffer,
  };
}

function pointOnLatLonPolyline(points, distance) {
  if (!points || points.length === 0) return null;
  if (distance <= 0) return { lat: points[0][0], lon: points[0][1] };
  let rem = distance;
  for (let i = 1; i < points.length; i++) {
    const a = { lat: points[i - 1][0], lon: points[i - 1][1] };
    const b = { lat: points[i][0], lon: points[i][1] };
    const segLen = distMeters(a, b);
    if (rem <= segLen) {
      const fraction = segLen <= 0 ? 0 : rem / segLen;
      return {
        lat: a.lat + (b.lat - a.lat) * fraction,
        lon: a.lon + (b.lon - a.lon) * fraction,
      };
    }
    rem -= segLen;
  }
  const last = points[points.length - 1];
  return { lat: last[0], lon: last[1] };
}

/**
 * Exact port of FTTHMap FiberRouteAnalyzer::locateOpticalDistance.
 */
function locateOpticalDistance(segments, opticalDistance) {
  if (!Array.isArray(segments) || segments.length === 0 || opticalDistance < 0) {
    return null;
  }
  let remaining = opticalDistance;

  for (let segIdx = 0; segIdx < segments.length; segIdx++) {
    const segment = segments[segIdx];
    const opticalLength = segment.opticalLengthM || 0;

    if (remaining > opticalLength) {
      remaining -= opticalLength;
      continue;
    }

    const geoLength = segment.geoLengthM || 0;
    const extraSpare = segment.extraSpareM || 0;
    const stretchFactor = geoLength > 0 ? (geoLength + extraSpare) / geoLength : 1.0;

    let prevGeoOffset = 0.0;
    for (const slack of segment.slacks || []) {
      const slackOffset = slack.geoOffsetM || 0;
      const spanOptical = Math.max(0.0, (slackOffset - prevGeoOffset) * stretchFactor);

      if (remaining <= spanOptical) {
        const geoDist = prevGeoOffset + (stretchFactor > 0 ? remaining / stretchFactor : 0.0);
        return {
          point: pointOnLatLonPolyline(segment.points, geoDist),
          cableName: segment.cableName,
          sourceFile: segment.sourceFile,
          segmentIndex: segIdx,
          geoDistInSegment: geoDist,
          matchedSlack: null,
        };
      }

      remaining -= spanOptical;

      if (remaining <= (slack.spareMeters || 0)) {
        return {
          point: pointOnLatLonPolyline(segment.points, slackOffset),
          cableName: segment.cableName,
          sourceFile: segment.sourceFile,
          segmentIndex: segIdx,
          geoDistInSegment: slackOffset,
          matchedSlack: slack.name,
        };
      }

      remaining -= slack.spareMeters || 0;
      prevGeoOffset = slackOffset;
    }

    const geoDist = Math.min(
      geoLength,
      prevGeoOffset + (stretchFactor > 0 ? remaining / stretchFactor : 0.0)
    );
    return {
      point: pointOnLatLonPolyline(segment.points, geoDist),
      cableName: segment.cableName,
      sourceFile: segment.sourceFile,
      segmentIndex: segIdx,
      geoDistInSegment: geoDist,
      matchedSlack: null,
    };
  }

  return null;
}

module.exports = {
  calculateOltToFdt,
  locateOpticalDistance,
  parseNetworkFile,
  deduplicatePoints,
  segmentToSegmentClosest,
};
